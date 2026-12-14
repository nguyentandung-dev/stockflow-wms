package com.nguyentandung.stockflow.wms.auth.infrastructure.security;

import java.io.IOException;
import java.net.URI;
import java.util.List;

import com.nguyentandung.stockflow.wms.shared.response.ApiResponse;
import com.nguyentandung.stockflow.wms.auth.application.AccountProtectionProperties;
import jakarta.servlet.DispatcherType;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.AccessDeniedHandler;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.DefaultCorsProcessor;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import org.springframework.web.filter.CorsFilter;
import tools.jackson.databind.json.JsonMapper;

@Configuration(proxyBeanMethods = false)
@EnableMethodSecurity
@EnableConfigurationProperties({SecurityProperties.class, AccountProtectionProperties.class})
class SecurityConfiguration {

    private static final String ACCESS_DENIED = "Access denied";

    @Bean
    SecurityFilterChain apiSecurity(HttpSecurity http, SecurityProperties properties, Environment environment,
            JsonMapper jsonMapper, SessionJwtAuthenticationConverter sessionAuthentication) {
        AuthenticationEntryPoint unauthorized = (request, response, exception) -> {
            response.setHeader(HttpHeaders.WWW_AUTHENTICATE, "Bearer");
            writeError(response, HttpStatus.UNAUTHORIZED, "Authentication required", jsonMapper);
        };
        AccessDeniedHandler forbidden = (request, response, exception) ->
                writeError(response, HttpStatus.FORBIDDEN, ACCESS_DENIED, jsonMapper);

        return http
                .addFilter(corsFilter(properties, environment, jsonMapper))
                .csrf(AbstractHttpConfigurer::disable)
                .formLogin(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(requests -> requests
                        .dispatcherTypeMatchers(DispatcherType.ERROR).permitAll()
                        .requestMatchers(HttpMethod.GET, "/actuator/health").permitAll()
                        .requestMatchers(HttpMethod.HEAD, "/actuator/health").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/v1/auth/login", "/api/v1/auth/refresh", "/api/v1/auth/mfa/verify").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/auth/browser/csrf").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/v1/auth/browser/login",
                                "/api/v1/auth/browser/refresh", "/api/v1/auth/browser/logout",
                                "/api/v1/auth/browser/recovery/request", "/api/v1/auth/browser/recovery/check",
                                "/api/v1/auth/browser/recovery/reset", "/api/v1/auth/browser/mfa/verify").permitAll()
                        .anyRequest().authenticated())
                .exceptionHandling(exceptions -> exceptions
                        .authenticationEntryPoint(unauthorized)
                        .accessDeniedHandler(forbidden))
                .oauth2ResourceServer(resourceServer -> resourceServer
                        .authenticationEntryPoint(unauthorized)
                        .accessDeniedHandler(forbidden)
                        .jwt(jwt -> jwt.jwtAuthenticationConverter(sessionAuthentication)))
                .build();
    }

    @Bean
    PasswordEncoder passwordEncoder(SecurityProperties properties) {
        return new CheckedBCryptPasswordEncoder(properties.bcryptStrength());
    }

    private CorsFilter corsFilter(SecurityProperties properties, Environment environment, JsonMapper jsonMapper) {
        List<String> allowedOrigins = properties.allowedOrigins();
        boolean production = environment.matchesProfiles("prod");
        allowedOrigins.forEach(origin -> validateOrigin(origin, production));

        var configuration = new CorsConfiguration();
        configuration.setAllowedOrigins(allowedOrigins);
        configuration.setAllowedMethods(List.of("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        configuration.setAllowedHeaders(List.of(HttpHeaders.AUTHORIZATION, HttpHeaders.CONTENT_TYPE, "Idempotency-Key"));
        configuration.setAllowCredentials(false);
        configuration.setMaxAge(600L);

        var source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", configuration);
        var filter = new CorsFilter(request -> request.getRequestURI().startsWith(request.getContextPath() + "/api/v1/auth/browser/")
                ? null : source.getCorsConfiguration(request));
        filter.setCorsProcessor(new DefaultCorsProcessor() {
            @Override
            protected void rejectRequest(ServerHttpResponse response) throws IOException {
                response.setStatusCode(HttpStatus.FORBIDDEN);
                response.getHeaders().setContentType(MediaType.APPLICATION_JSON);
                jsonMapper.writeValue(response.getBody(), ApiResponse.failure(ACCESS_DENIED));
            }
        });
        return filter;
    }

    private void validateOrigin(String origin, boolean production) {
        URI uri = URI.create(origin);
        boolean hasAllowedScheme = "https".equals(uri.getScheme())
                || (!production && "http".equals(uri.getScheme()));
        if (!hasAllowedScheme || uri.getHost() == null || !uri.getRawPath().isEmpty()
                || uri.getRawQuery() != null || uri.getRawFragment() != null || uri.getRawUserInfo() != null) {
            throw new IllegalArgumentException("CORS origins must be exact origins and use HTTPS in production");
        }
    }

    private static void writeError(HttpServletResponse response, HttpStatus status, String message,
            JsonMapper jsonMapper) throws IOException {
        response.setStatus(status.value());
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        jsonMapper.writeValue(response.getOutputStream(), ApiResponse.failure(message));
    }
}
