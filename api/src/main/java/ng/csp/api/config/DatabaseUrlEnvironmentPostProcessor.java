package ng.csp.api.config;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import org.springframework.boot.EnvironmentPostProcessor;
import org.springframework.boot.SpringApplication;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.MapPropertySource;

/**
 * Translates PaaS-style {@code postgres://user:pass@host:port/db} connection strings (used by
 * Render, Neon, Fly.io, and Railway) into JDBC properties before {@code DataSource} initialization.
 */
public class DatabaseUrlEnvironmentPostProcessor implements EnvironmentPostProcessor {

  @Override
  public void postProcessEnvironment(
      ConfigurableEnvironment environment, SpringApplication application) {
    String raw = environment.getProperty("DATABASE_URL");
    if (raw == null) {
      return;
    }
    String trimmed = raw.trim();
    if (!trimmed.startsWith("postgres://") && !trimmed.startsWith("postgresql://")) {
      return;
    }

    URI uri = URI.create(trimmed);
    StringBuilder jdbc = new StringBuilder("jdbc:postgresql://").append(uri.getHost());
    if (uri.getPort() > 0) {
      jdbc.append(':').append(uri.getPort());
    }
    jdbc.append(uri.getRawPath() == null || uri.getRawPath().isEmpty() ? "/postgres" : uri.getRawPath());
    if (uri.getRawQuery() != null && !uri.getRawQuery().isEmpty()) {
      jdbc.append('?').append(uri.getRawQuery());
    }

    var overrides = new HashMap<String, Object>();
    overrides.put("DATABASE_URL", jdbc.toString());
    overrides.put("spring.datasource.url", jdbc.toString());

    String userInfo = uri.getRawUserInfo();
    if (userInfo != null && !userInfo.isEmpty()) {
      int colon = userInfo.indexOf(':');
      String user =
          URLDecoder.decode(colon >= 0 ? userInfo.substring(0, colon) : userInfo, StandardCharsets.UTF_8);
      overrides.put("DATABASE_USER", user);
      overrides.put("spring.datasource.username", user);
      if (colon >= 0) {
        String pass = URLDecoder.decode(userInfo.substring(colon + 1), StandardCharsets.UTF_8);
        overrides.put("DATABASE_PASSWORD", pass);
        overrides.put("spring.datasource.password", pass);
      }
    }

    environment.getPropertySources().addFirst(new MapPropertySource("csp-database-url", overrides));
  }
}
