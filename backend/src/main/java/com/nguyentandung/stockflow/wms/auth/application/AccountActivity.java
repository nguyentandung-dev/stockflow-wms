package com.nguyentandung.stockflow.wms.auth.application;

import java.time.OffsetDateTime;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AccountActivity {
    private final JdbcTemplate jdbc;

    AccountActivity(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional(readOnly = true)
    public List<Event> recentFor(SessionPrincipal principal) {
        return jdbc.query("""
                select action, created_at
                from audit_logs
                where entity_id = ?
                  and ((entity_type = 'AUTH_ACCOUNT' and action in ('AUTH_LOGIN_SUCCESS', 'AUTH_MFA_ENABLED'))
                    or (entity_type = 'USER_PREFERENCES' and action = 'PROFILE_UPDATED')
                    or (entity_type = 'USER' and action = 'USER_PASSWORD_RESET'))
                order by created_at desc, id desc
                limit 50
                """, (row, index) -> new Event(row.getString("action"),
                        row.getObject("created_at", OffsetDateTime.class)), Long.toString(principal.userId()));
    }

    public record Event(String type, OffsetDateTime timestamp) {}
}
