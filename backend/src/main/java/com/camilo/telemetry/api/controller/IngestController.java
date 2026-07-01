package com.camilo.telemetry.api.controller;

import com.camilo.telemetry.api.dto.IngestTelemetryRequest;
import com.camilo.telemetry.api.service.TelemetryService;
import jakarta.validation.Valid;
import org.bson.Document;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/ingest")
public class IngestController {

    private final TelemetryService telemetryService;

    public IngestController(TelemetryService telemetryService) {
        this.telemetryService = telemetryService;
    }

    @PostMapping("/telemetry")
    public ResponseEntity<Document> ingest(@Valid @RequestBody IngestTelemetryRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(telemetryService.ingestTelemetry(request));
    }
}
