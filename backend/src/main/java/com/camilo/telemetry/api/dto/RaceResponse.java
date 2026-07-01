package com.camilo.telemetry.api.dto;

import com.camilo.telemetry.api.model.Race;
import com.camilo.telemetry.api.model.RaceStatus;

import java.time.Instant;

public class RaceResponse {

    private String id;
    private String raceCode;
    private String name;
    private String telemetryCollection;
    private RaceStatus status;
    private Instant startedAt;
    private Instant endedAt;

    public static RaceResponse from(Race race) {
        RaceResponse response = new RaceResponse();
        response.id = race.getId();
        response.raceCode = race.getRaceCode();
        response.name = race.getName();
        response.telemetryCollection = race.getTelemetryCollection();
        response.status = race.getStatus();
        response.startedAt = race.getStartedAt();
        response.endedAt = race.getEndedAt();
        return response;
    }

    public String getId() {
        return id;
    }

    public String getRaceCode() {
        return raceCode;
    }

    public String getName() {
        return name;
    }

    public String getTelemetryCollection() {
        return telemetryCollection;
    }

    public RaceStatus getStatus() {
        return status;
    }

    public Instant getStartedAt() {
        return startedAt;
    }

    public Instant getEndedAt() {
        return endedAt;
    }
}
