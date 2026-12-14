package com.nguyentandung.stockflow.wms;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

class ProfileMigrationTests {
    @Test void upgradesExistingSyntheticAccountsWithoutChangingIdentityAndValidatesTwice() {
        try (var database = new PostgreSQLContainer(DockerImageName.parse(System.getProperty("stockflow.test.postgres-image",
                "postgres:16-alpine@sha256:a0aa83bb6b608d6d3471e79745b6be0fd25f09d1ae6a2ad87bb4b0074816ffbf"))
                .asCompatibleSubstituteFor("postgres"))
                .withPassword(UUID.randomUUID().toString())
                .withEnv("POSTGRES_INITDB_ARGS", "--encoding=UTF8 --locale-provider=icu --icu-locale=und")) {
            database.start();
            var source = new DriverManagerDataSource(database.getJdbcUrl(), database.getUsername(), database.getPassword());
            Flyway.configure().dataSource(source).target("42").cleanDisabled(true).load().migrate();
            var jdbc = new JdbcTemplate(source);
            long id = jdbc.queryForObject("insert into users(username,password_hash) values ('synthetic-profile-upgrade','not-a-login-hash') returning id", Long.class);
            var before = jdbc.queryForList("select * from users order by id");
            var roles = jdbc.queryForList("select * from user_roles order by user_id,role_id");
            var flyway = Flyway.configure().dataSource(source).cleanDisabled(true).load();
            assertThat(flyway.migrate().migrationsExecuted).isEqualTo(3);
            flyway.validate();
            assertThat(flyway.migrate().migrationsExecuted).isZero();
            assertThat(jdbc.queryForList("select * from users order by id")).isEqualTo(before);
            assertThat(jdbc.queryForList("select * from user_roles order by user_id,role_id")).isEqualTo(roles);
            assertThat(jdbc.queryForObject("select count(*) from user_preferences", Long.class)).isZero();
            assertThatThrownBy(() -> jdbc.update("insert into user_preferences(user_id,language,version) values (?,'fr',1)", id)).isInstanceOf(org.springframework.dao.DataAccessException.class);
            jdbc.update("insert into user_preferences(user_id,language,version) values (?,'vi',1)", id);
            assertThat(jdbc.queryForObject("select language from user_preferences where user_id=?", String.class, id)).isEqualTo("vi");
        }
    }
}
