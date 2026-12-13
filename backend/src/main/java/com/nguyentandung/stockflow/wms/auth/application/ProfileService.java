package com.nguyentandung.stockflow.wms.auth.application;

import static com.nguyentandung.stockflow.wms.auth.application.ProfileModels.*;
import java.util.ArrayList;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;
import com.nguyentandung.stockflow.wms.system.application.SecurityAudit;

@Service
public class ProfileService {
    private final JdbcTemplate jdbc;
    private final SecurityAudit audit;

    public ProfileService(JdbcTemplate jdbc, SecurityAudit audit) { this.jdbc = jdbc; this.audit = audit; }

    @Transactional(readOnly = true)
    public View get(long userId, String browserLanguage) {
        return read(userId, browserLanguage);
    }

    @Transactional
    public View save(long userId, Update request, String browserLanguage) {
        // Serialize even the absent-row/first-save case. Reset never deletes the version.
        jdbc.queryForObject("select id from users where id=? for update", Long.class, userId);
        View before = read(userId, browserLanguage);
        if (before.version() != request.version().longValueExact()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Profile changed; reload before saving");
        }
        String name = request.displayName() == null ? null : request.displayName().strip();
        if (name != null && name.isEmpty()) name = null;
        if (name != null && (name.length() > 80 || name.codePoints().anyMatch(c ->
                Character.isISOControl(c) || c == '<' || c == '>'))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid display name");
        }
        Overrides next = new Overrides(name, request.language(), request.timeZone());
        jdbc.update("""
            insert into user_preferences(user_id,display_name,language,time_zone,version) values (?,?,?,?,?)
            on conflict(user_id) do update set display_name=excluded.display_name,
                language=excluded.language,time_zone=excluded.time_zone,version=excluded.version
            """, userId, next.displayName(), next.language(), next.timeZone(), before.version() + 1);
        var fields = new ArrayList<String>();
        if (!java.util.Objects.equals(before.overrides().displayName(), next.displayName())) fields.add("displayName");
        if (!java.util.Objects.equals(before.overrides().language(), next.language())) fields.add("language");
        if (!java.util.Objects.equals(before.overrides().timeZone(), next.timeZone())) fields.add("timeZone");
        audit.recordAdministration(userId, "PROFILE_UPDATED", "USER_PREFERENCES", Long.toString(userId),
                Map.of(), Map.of("changedFields", fields));
        return read(userId, browserLanguage);
    }

    private View read(long userId, String browserLanguage) {
        return jdbc.queryForObject("""
            select u.username,p.display_name,p.language,p.time_zone,coalesce(p.version,0) as version
            from users u left join user_preferences p on p.user_id=u.id where u.id=?
            """, (rs, row) -> {
                var saved = new Overrides(rs.getString("display_name"), rs.getString("language"), rs.getString("time_zone"));
                var effective = new Overrides(saved.displayName() == null ? rs.getString("username") : saved.displayName(),
                        saved.language() == null ? browserLanguage : saved.language(),
                        saved.timeZone() == null ? "Asia/Ho_Chi_Minh" : saved.timeZone());
                return new View(rs.getLong("version"), saved, effective);
            }, userId);
    }
}
