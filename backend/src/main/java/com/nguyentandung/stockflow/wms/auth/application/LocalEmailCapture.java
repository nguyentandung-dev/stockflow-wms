package com.nguyentandung.stockflow.wms.auth.application;

import java.time.OffsetDateTime;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.context.annotation.Configuration;

@Component
class LocalEmailCapture implements EmailDelivery {
    private final JdbcTemplate jdbc;

    LocalEmailCapture(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Scheduled(fixedDelay = 60_000)
    public void purgeExpired() {
        jdbc.update("delete from email_verification where expires_at <= now()");
        jdbc.update("delete from local_mail_capture where expires_at <= now()");
        jdbc.update("delete from email_request_budget where window_start < now() - interval '1 hour'");
    }

    @Override
    public void enqueue(long userId, String purpose, String recipient, String subject, String body,
            OffsetDateTime expires) {
        jdbc.update("""
            insert into local_mail_capture(user_id,purpose,recipient,subject,body,expires_at)
            values (?,?,?,?,?,?) on conflict(user_id,purpose) do update set
            recipient=excluded.recipient,subject=excluded.subject,body=excluded.body,expires_at=excluded.expires_at
            """, userId, purpose, recipient, subject, body, expires);
    }
}

@Configuration(proxyBeanMethods = false)
@EnableScheduling
class EmailCaptureScheduling {}
