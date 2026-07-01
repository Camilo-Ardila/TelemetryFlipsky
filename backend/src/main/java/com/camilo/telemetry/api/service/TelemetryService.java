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
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;

@Service
public class TelemetryService {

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
                .append("speedKmh", toDouble(payload.get("kmh"), "kmh"));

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

    private void validatePayload(Map<String, Object> payload) {
        if (!"vesc".equals(String.valueOf(payload.get("t")))) {
            throw new IllegalArgumentException("Invalid payload type, expected t=vesc");
        }

        List<String> requiredKeys = List.of("q", "ms", "ok", "rpm", "kmh", "v", "ci", "p");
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
