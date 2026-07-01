package com.camilo.telemetry.api.service;

import com.camilo.telemetry.api.dto.CreateRaceRequest;
import com.camilo.telemetry.api.dto.IngestTelemetryRequest;
import com.camilo.telemetry.api.model.Race;
import com.camilo.telemetry.api.model.RaceStatus;
import com.camilo.telemetry.api.repository.RaceRepository;
import org.bson.Document;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.data.domain.Sort;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.index.Index;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;

@Service
public class TelemetryService {

    private static final List<String> SUMMARY_KEYS = List.of(
            "deliveredCurrentA",
            "powerW",
            "electricalRpm",
            "speedKmh",
            "mosfetTempC"
    );

    private final RaceRepository raceRepository;
    private final MongoTemplate mongoTemplate;
    private final SimpMessagingTemplate messagingTemplate;

    public TelemetryService(RaceRepository raceRepository, MongoTemplate mongoTemplate, SimpMessagingTemplate messagingTemplate) {
        this.raceRepository = raceRepository;
        this.mongoTemplate = mongoTemplate;
        this.messagingTemplate = messagingTemplate;
    }

    public Race createRace(CreateRaceRequest request) {
        String raceCode = request.getRaceCode().trim();

        if (raceRepository.findByRaceCode(raceCode).isPresent()) {
            throw new IllegalStateException("Race code already exists");
        }

        String suffix = DateTimeFormatter.ofPattern("yyyyMMdd_HHmm")
            .withLocale(Locale.ROOT)
            .withZone(ZoneOffset.UTC)
            .format(Instant.now());
        String collectionName = "tlm_" + slugify(raceCode) + "_" + suffix;

        if (!mongoTemplate.collectionExists(collectionName)) {
            mongoTemplate.createCollection(collectionName);
        }

        mongoTemplate.indexOps(collectionName).createIndex(new Index().on("seq", Sort.Direction.ASC).unique());
        mongoTemplate.indexOps(collectionName).createIndex(new Index().on("receivedAt", Sort.Direction.DESC));

        Race race = new Race();
        race.setRaceCode(raceCode);
        race.setName(request.getName().trim());
        race.setTelemetryCollection(collectionName);
        race.setStatus(RaceStatus.ACTIVE);
        race.setStartedAt(Instant.now());
        race.setCreatedAt(Instant.now());
        race.setUpdatedAt(Instant.now());

        return raceRepository.save(race);
    }

    public List<Race> listRaces(Optional<String> status) {
        if (status.isEmpty()) {
            return raceRepository.findAll();
        }

        RaceStatus raceStatus = RaceStatus.valueOf(status.get().toUpperCase(Locale.ROOT));
        return raceRepository.findByStatus(raceStatus);
    }

    public Race finishRace(String raceId) {
        Race race = raceRepository.findById(raceId)
                .orElseThrow(() -> new IllegalArgumentException("Race not found"));

        if (race.getStatus() == RaceStatus.FINISHED) {
            return race;
        }

        race.setStatus(RaceStatus.FINISHED);
        race.setEndedAt(Instant.now());
        race.setUpdatedAt(Instant.now());

        return raceRepository.save(race);
    }

    public Document ingestTelemetry(IngestTelemetryRequest request) {
        Race race = raceRepository.findByRaceCode(request.getRaceCode().trim())
                .orElseThrow(() -> new IllegalArgumentException("Race not found"));

        if (race.getStatus() != RaceStatus.ACTIVE) {
            throw new IllegalStateException("Race is not active");
        }

        Map<String, Object> payload = request.getPayload();
        validatePayload(payload);

        long seq = toLong(payload.get("q"), "q");
        long deviceMs = toLong(payload.get("ms"), "ms");

        Document metrics = new Document()
                .append("batteryVoltageV", toDouble(payload.get("v"), "v"))
                .append("deliveredCurrentA", toDouble(payload.get("ci"), "ci"))
                .append("powerW", toDouble(payload.get("p"), "p"))
                .append("electricalRpm", toDouble(payload.get("rpm"), "rpm"))
                .append("speedKmh", toDouble(payload.get("kmh"), "kmh"))
                .append("mosfetTempC", toDouble(payload.get("tf"), "tf"));

        Document document = new Document()
                .append("raceId", race.getId())
                .append("raceCode", race.getRaceCode())
                .append("gatewayId", request.getGatewayId())
                .append("sourceType", payload.get("t"))
                .append("seq", seq)
                .append("deviceMs", deviceMs)
                .append("receivedAt", Instant.now())
                .append("quality", new Document("ok", toLong(payload.get("ok"), "ok") == 1))
                .append("metrics", metrics)
            .append("metricTimestamps", buildMetricTimestamps())
                .append("raw", new Document(payload));

        try {
            mongoTemplate.insert(document, race.getTelemetryCollection());
        } catch (DuplicateKeyException ex) {
            Query query = new Query(Criteria.where("seq").is(seq));
            Document existing = mongoTemplate.findOne(query, Document.class, race.getTelemetryCollection());
            if (existing != null) {
                return existing;
            }
            throw ex;
        }

        messagingTemplate.convertAndSend("/topic/races/" + race.getRaceCode(), document);
        return document;
    }

    public Document getLatestByRaceId(String raceId) {
        Race race = raceRepository.findById(raceId)
                .orElseThrow(() -> new IllegalArgumentException("Race not found"));

        Query query = new Query().with(Sort.by(Sort.Direction.DESC, "receivedAt")).limit(1);
        Document latest = mongoTemplate.findOne(query, Document.class, race.getTelemetryCollection());

        if (latest == null) {
            return new Document();
        }

        return latest;
    }

    public List<Document> getHistoryByRaceId(String raceId, int limit) {
        Race race = raceRepository.findById(raceId)
                .orElseThrow(() -> new IllegalArgumentException("Race not found"));

        int safeLimit = Math.max(1, Math.min(limit, 2000));
        Query query = new Query().with(Sort.by(Sort.Direction.DESC, "receivedAt")).limit(safeLimit);
        return mongoTemplate.find(query, Document.class, race.getTelemetryCollection());
    }

    public Document getRaceSummaryByRaceId(String raceId) {
        Race race = raceRepository.findById(raceId)
                .orElseThrow(() -> new IllegalArgumentException("Race not found"));

        Query query = new Query().with(Sort.by(Sort.Direction.ASC, "receivedAt"));
        List<Document> samples = mongoTemplate.find(query, Document.class, race.getTelemetryCollection());

        Document metricsSummary = new Document();

        for (String key : SUMMARY_KEYS) {
            double sum = 0;
            int count = 0;
            Double max = null;

            for (Document sample : samples) {
                Document sampleMetrics = sample.get("metrics", Document.class);
                if (sampleMetrics == null) {
                    continue;
                }

                Object rawValue = sampleMetrics.get(key);
                if (!(rawValue instanceof Number number)) {
                    continue;
                }

                double value = number.doubleValue();
                sum += value;
                count += 1;
                max = max == null ? value : Math.max(max, value);
            }

            double average = count > 0 ? (sum / count) : Double.NaN;
            metricsSummary.append(key, new Document()
                    .append("max", max)
                    .append("average", Double.isNaN(average) ? null : average));
        }

        String startedAt = samples.isEmpty() ? null : getIsoInstant(samples.get(0).get("receivedAt"));
        String endedAt = samples.isEmpty() ? null : getIsoInstant(samples.get(samples.size() - 1).get("receivedAt"));

        return new Document()
                .append("raceId", race.getId())
                .append("raceCode", race.getRaceCode())
                .append("raceName", race.getName())
                .append("status", race.getStatus().name())
                .append("sampleCount", samples.size())
                .append("startedAt", startedAt)
                .append("endedAt", endedAt)
                .append("metrics", metricsSummary);
    }

    public String getRaceTelemetryCsv(String raceId) {
        Race race = raceRepository.findById(raceId)
                .orElseThrow(() -> new IllegalArgumentException("Race not found"));

        Query query = new Query().with(Sort.by(Sort.Direction.ASC, "receivedAt"));
        List<Document> samples = mongoTemplate.find(query, Document.class, race.getTelemetryCollection());

        StringBuilder csv = new StringBuilder();
        csv.append("raceId,raceCode,seq,receivedAt,deviceMs,batteryVoltageV,deliveredCurrentA,powerW,electricalRpm,speedKmh,mosfetTempC,ok");
        csv.append('\n');

        for (Document sample : samples) {
            Document metrics = sample.get("metrics", Document.class);
            Document quality = sample.get("quality", Document.class);

            csv.append(csvValue(sample.get("raceId"))).append(',')
                    .append(csvValue(sample.get("raceCode"))).append(',')
                    .append(csvValue(sample.get("seq"))).append(',')
                    .append(csvValue(getIsoInstant(sample.get("receivedAt")))).append(',')
                    .append(csvValue(sample.get("deviceMs"))).append(',')
                    .append(csvValue(metricValue(metrics, "batteryVoltageV"))).append(',')
                    .append(csvValue(metricValue(metrics, "deliveredCurrentA"))).append(',')
                    .append(csvValue(metricValue(metrics, "powerW"))).append(',')
                    .append(csvValue(metricValue(metrics, "electricalRpm"))).append(',')
                    .append(csvValue(metricValue(metrics, "speedKmh"))).append(',')
                    .append(csvValue(metricValue(metrics, "mosfetTempC"))).append(',')
                    .append(csvValue(quality == null ? null : quality.get("ok")))
                    .append('\n');
        }

        return csv.toString();
    }

    private Document buildMetricTimestamps() {
        Instant now = Instant.now();
        return new Document(new LinkedHashMap<>(Map.of(
                "batteryVoltageV", now,
                "deliveredCurrentA", now,
                "powerW", now,
                "electricalRpm", now,
                "speedKmh", now,
                "mosfetTempC", now
        )));
    }

    private Object metricValue(Document metrics, String key) {
        if (metrics == null) {
            return null;
        }
        return metrics.get(key);
    }

    private String getIsoInstant(Object value) {
        if (value instanceof Instant instant) {
            return instant.toString();
        }
        if (value == null) {
            return null;
        }
        return String.valueOf(value);
    }

    private String csvValue(Object value) {
        if (value == null) {
            return "";
        }

        String raw = String.valueOf(value);
        String escaped = raw.replace("\"", "\"\"");
        return "\"" + escaped + "\"";
    }

    private void validatePayload(Map<String, Object> payload) {
        if (!"vesc".equals(String.valueOf(payload.get("t")))) {
            throw new IllegalArgumentException("Invalid payload type, expected t=vesc");
        }

        List<String> requiredKeys = List.of("q", "ms", "ok", "rpm", "kmh", "v", "ci", "p", "tf");
        for (String key : requiredKeys) {
            if (!payload.containsKey(key)) {
                throw new IllegalArgumentException("Missing payload field: " + key);
            }
        }
    }

    private String slugify(String input) {
        return input.toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9]+", "_")
                .replaceAll("^_+", "")
                .replaceAll("_+$", "");
    }

    private long toLong(Object value, String key) {
        if (value == null) {
            throw new IllegalArgumentException("Payload field is null: " + key);
        }
        try {
            if (value instanceof Number number) {
                return number.longValue();
            }
            return Long.parseLong(String.valueOf(value));
        } catch (NumberFormatException ex) {
            throw new IllegalArgumentException("Payload field must be integer-like: " + key);
        }
    }

    private double toDouble(Object value, String key) {
        if (value == null) {
            throw new IllegalArgumentException("Payload field is null: " + key);
        }
        try {
            if (value instanceof Number number) {
                return number.doubleValue();
            }
            return Double.parseDouble(String.valueOf(value));
        } catch (NumberFormatException ex) {
            throw new IllegalArgumentException("Payload field must be numeric: " + key);
        }
    }
}
