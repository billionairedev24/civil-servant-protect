package ng.csp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import java.util.Map;
import ng.csp.api.auth.OtpStore;
import ng.csp.api.config.CspProperties;
import ng.csp.api.config.DatabaseUrlEnvironmentPostProcessor;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.SpringApplication;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.data.redis.core.StringRedisTemplate;

class DemoModeUnitTest {

  @Test
  @DisplayName("in-memory OtpStore tracks attempts, consumes on use, and enforces lockouts")
  @SuppressWarnings("unchecked")
  void inMemoryOtpStoreWorksWithoutRedis() {
    ObjectProvider<StringRedisTemplate> empty = mock(ObjectProvider.class);
    var props =
        new CspProperties(
            "secret-that-is-at-least-thirty-two-chars",
            null,
            null,
            null,
            null,
            null,
            null,
            new CspProperties.Otp(true, "000000", "memory"));
    var store = new OtpStore(empty, props);

    var id = store.create("+2348030000214", "123456");
    var loaded = store.find(id).orElseThrow();
    assertThat(OtpStore.matches(loaded.codeHash(), "123456")).isTrue();
    assertThat(store.recordFailure(id)).isEqualTo(1);
    store.consume(id);
    assertThat(store.find(id)).isEmpty();

    assertThat(store.isLocked("+2348030000214")).isFalse();
    store.lock("+2348030000214");
    assertThat(store.isLocked("+2348030000214")).isTrue();
  }

  @Test
  @DisplayName("PaaS postgres:// URLs are translated into JDBC url, username, and password")
  void translatesPaasDatabaseUrl() {
    var env = new StandardEnvironment();
    env.getPropertySources()
        .addFirst(
            new MapPropertySource(
                "paas",
                Map.of("DATABASE_URL", "postgres://csp:my%3Apass@db.internal:5432/csp?sslmode=require")));

    new DatabaseUrlEnvironmentPostProcessor()
        .postProcessEnvironment(env, new SpringApplication(Object.class));

    assertThat(env.getProperty("spring.datasource.url"))
        .isEqualTo("jdbc:postgresql://db.internal:5432/csp?sslmode=require");
    assertThat(env.getProperty("spring.datasource.username")).isEqualTo("csp");
    assertThat(env.getProperty("spring.datasource.password")).isEqualTo("my:pass");
  }
}
