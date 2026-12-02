-- Runs once, the first time the container's data volume is created.
-- A separate database for automated tests, so tests never wipe your dev data.
CREATE DATABASE fileshare_test OWNER fileshare;
