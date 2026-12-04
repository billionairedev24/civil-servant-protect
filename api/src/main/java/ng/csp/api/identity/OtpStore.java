package ng.csp.api.identity;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import ng.csp.api.config.CspProperties;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

/**
 * Sign-in challenges, backed by Redis in production or in-memory for standalone demos.
 *
 * <p>The build spec puts OTP challenges, rate limits and console sessions in Redis rather than
 * Postgres so the ledger database never accumulates transient sign-in state. When {@code
 * csp.otp.store=memory} (the default for single-node demos), challenges and lockouts stay in memory
 * with the same TTL and attempt rules so Redis is not required.
 */
@Component
public class OtpStore {

  /** Three attempts per challenge, then a fifteen-minute lock — straight from the spec. */
  public static final int MAX_ATTEMPTS = 3;
  public static final Duration LOCK = Duration.ofMinutes(15);
  public static final Duration CHALLENGE_TTL = Duration.ofMinutes(5);

  private static final String CHALLENGE = "csp:otp:challenge:";
  private static final String LOCKOUT = "csp:otp:lock:";

  private final StringRedisTemplate redis;
  private final boolean memoryMode;
  private final ConcurrentHashMap<UUID, MemoryChallenge> memoryChallenges =
      new ConcurrentHashMap<>();
  private final ConcurrentHashMap<String, Instant> memoryLocks = new ConcurrentHashMap<>();

  private record MemoryChallenge(
      UUID id,
      String msisdn,
      String codeHash,
      AtomicInteger attempts,
      UUID aboutMemberId,
      Instant expiresAt) {}

  public OtpStore(ObjectProvider<StringRedisTemplate> redisProvider, CspProperties props) {
    this.memoryMode = props.otp().usesMemory();
    if (this.memoryMode) {
      this.redis = null;
    } else {
      this.redis = redisProvider.getIfAvailable();
      if (this.redis == null) {
        throw new IllegalStateException(
            "csp.otp.store=redis requires StringRedisTemplate to be configured");
      }
    }
  }

  /**
   * @param aboutMemberId set only on a next-of-kin sign-in: the member who has died.
   *     Pinned when the challenge is made rather than worked out at verify time, because one
   *     number can be named by two members — a woman on her husband's record and her brother's —
   *     and "which of them is this code for" is not a question to answer by guessing.
   */
  public record Challenge(
      UUID id, String msisdn, String codeHash, int attempts, UUID aboutMemberId) {}

  public UUID create(String msisdn, String code) {
    return create(msisdn, code, null);
  }

  public UUID create(String msisdn, String code, UUID aboutMemberId) {
    var id = UUID.randomUUID();
    if (memoryMode) {
      var now = Instant.now();
      memoryChallenges.entrySet().removeIf(e -> e.getValue().expiresAt().isBefore(now));
      memoryChallenges.put(
          id,
          new MemoryChallenge(
              id,
              msisdn,
              sha256(code),
              new AtomicInteger(0),
              aboutMemberId,
              now.plus(CHALLENGE_TTL)));
      return id;
    }

    var fields = new java.util.HashMap<String, String>();
    fields.put("msisdn", msisdn);
    fields.put("codeHash", sha256(code));
    fields.put("attempts", "0");
    if (aboutMemberId != null) {
      fields.put("about", aboutMemberId.toString());
    }
    redis.opsForHash().putAll(CHALLENGE + id, fields);
    redis.expire(CHALLENGE + id, CHALLENGE_TTL);
    return id;
  }

  public Optional<Challenge> find(UUID id) {
    if (memoryMode) {
      var entry = memoryChallenges.get(id);
      if (entry == null) {
        return Optional.empty();
      }
      if (entry.expiresAt().isBefore(Instant.now())) {
        memoryChallenges.remove(id, entry);
        return Optional.empty();
      }
      return Optional.of(
          new Challenge(
              entry.id(),
              entry.msisdn(),
              entry.codeHash(),
              entry.attempts().get(),
              entry.aboutMemberId()));
    }

    var hash = redis.opsForHash().entries(CHALLENGE + id);
    if (hash.isEmpty()) {
      return Optional.empty();
    }
    var about = (String) hash.get("about");
    return Optional.of(
        new Challenge(
            id,
            (String) hash.get("msisdn"),
            (String) hash.get("codeHash"),
            Integer.parseInt((String) hash.getOrDefault("attempts", "0")),
            about == null ? null : UUID.fromString(about)));
  }

  /** A used challenge is gone, not flagged — there is nothing to replay. */
  public void consume(UUID id) {
    if (memoryMode) {
      memoryChallenges.remove(id);
      return;
    }
    redis.delete(CHALLENGE + id);
  }

  /** Returns the new attempt count. */
  public int recordFailure(UUID id) {
    if (memoryMode) {
      var entry = memoryChallenges.get(id);
      return entry == null ? MAX_ATTEMPTS : entry.attempts().incrementAndGet();
    }
    var attempts = redis.opsForHash().increment(CHALLENGE + id, "attempts", 1L);
    return attempts == null ? MAX_ATTEMPTS : attempts.intValue();
  }

  public void lock(String msisdn) {
    if (memoryMode) {
      var now = Instant.now();
      memoryLocks.entrySet().removeIf(e -> e.getValue().isBefore(now));
      memoryLocks.put(msisdn, now.plus(LOCK));
      return;
    }
    redis.opsForValue().set(LOCKOUT + msisdn, "1", LOCK);
  }

  public boolean isLocked(String msisdn) {
    if (memoryMode) {
      var until = memoryLocks.get(msisdn);
      if (until == null) {
        return false;
      }
      if (until.isBefore(Instant.now())) {
        memoryLocks.remove(msisdn, until);
        return false;
      }
      return true;
    }
    return Boolean.TRUE.equals(redis.hasKey(LOCKOUT + msisdn));
  }

  /** Constant-time, so a wrong code cannot be found by timing the reply. */
  public static boolean matches(String storedHash, String code) {
    if (storedHash == null) {
      return false;
    }
    return MessageDigest.isEqual(
        storedHash.getBytes(StandardCharsets.UTF_8), sha256(code).getBytes(StandardCharsets.UTF_8));
  }

  private static String sha256(String value) {
    try {
      var digest = MessageDigest.getInstance("SHA-256");
      return HexFormat.of().formatHex(digest.digest(value.getBytes(StandardCharsets.UTF_8)));
    } catch (Exception e) {
      throw new IllegalStateException("SHA-256 unavailable", e);
    }
  }
}
