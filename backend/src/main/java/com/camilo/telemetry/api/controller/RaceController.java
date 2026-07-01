package com.camilo.telemetry.api.controller;

import com.camilo.telemetry.api.dto.CreateRaceRequest;
import com.camilo.telemetry.api.dto.RaceResponse;
import com.camilo.telemetry.api.model.Race;
import com.camilo.telemetry.api.service.TelemetryService;
import jakarta.validation.Valid;
import org.bson.Document;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Optional;

@RestController
@RequestMapping("/api/v1/races")
public class RaceController {

    private final TelemetryService telemetryService;

    public RaceController(TelemetryService telemetryService) {
        this.telemetryService = telemetryService;
    }

    @PostMapping
    public ResponseEntity<RaceResponse> createRace(@Valid @RequestBody CreateRaceRequest request) {
        Race race = telemetryService.createRace(request);
        return ResponseEntity.status(HttpStatus.CREATED).body(RaceResponse.from(race));
    }

    @GetMapping
    public List<RaceResponse> listRaces(@RequestParam(required = false) String status) {
        return telemetryService.listRaces(Optional.ofNullable(status)).stream().map(RaceResponse::from).toList();
    }

    @PatchMapping("/{raceId}/finish")
    public RaceResponse finishRace(@PathVariable String raceId) {
        return RaceResponse.from(telemetryService.finishRace(raceId));
    }

    @GetMapping("/{raceId}/latest")
    public Document latest(@PathVariable String raceId) {
        return telemetryService.getLatestByRaceId(raceId);
    }

    @GetMapping("/{raceId}/telemetry")
    public List<Document> history(@PathVariable String raceId, @RequestParam(defaultValue = "300") int limit) {
        return telemetryService.getHistoryByRaceId(raceId, limit);
    }

    @GetMapping("/{raceId}/summary")
    public Document summary(@PathVariable String raceId) {
        return telemetryService.getRaceSummaryByRaceId(raceId);
    }

    @GetMapping("/{raceId}/telemetry.csv")
    public ResponseEntity<String> telemetryCsv(@PathVariable String raceId) {
        String csv = telemetryService.getRaceTelemetryCsv(raceId);
        String filename = "race_" + raceId + "_telemetry.csv";

        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType("text/csv"))
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + filename + "\"")
                .body(csv);
    }
}
