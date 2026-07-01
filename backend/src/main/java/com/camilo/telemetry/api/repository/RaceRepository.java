package com.camilo.telemetry.api.repository;

import com.camilo.telemetry.api.model.Race;
import com.camilo.telemetry.api.model.RaceStatus;
import org.springframework.data.mongodb.repository.MongoRepository;

import java.util.List;
import java.util.Optional;

public interface RaceRepository extends MongoRepository<Race, String> {
    Optional<Race> findByRaceCode(String raceCode);
    List<Race> findByStatus(RaceStatus status);
}
