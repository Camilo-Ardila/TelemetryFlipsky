package com.camilo.telemetry.api.dto;

import jakarta.validation.constraints.NotBlank;

public class CreateRaceRequest {

    @NotBlank
    private String raceCode;

    @NotBlank
    private String name;

    public String getRaceCode() {
        return raceCode;
    }

    public void setRaceCode(String raceCode) {
        this.raceCode = raceCode;
    }

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }
}
