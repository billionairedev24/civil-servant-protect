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
 * Password-reset challenges for console officers, backed by Redis in production or in-memory for
 * standalone demos.
 *
 * <p>The OTP store's twin, deliberately a separate store rather than a second use of it: a
 * member sign-in challenge and an officer password-reset challenge are different credentials
 * for different doors, and sharing one store would let a code issued for one be tried against
 * the other. The rules are the same on purpose — five-minute code, three attempts, fifteen-
 * minute lock — so there is one set of numbers to remember and one bypass to close.
 *
 * <p>The code itself is never stored and never logged: only its SHA-256 hash, checked in
 * constant time, and the demo outbox holds the only readable copy for five minutes. No fixed
 * or echoed code exists here — {@code csp.otp.fixed-code} and {@code csp.otp.echo} are member
 * sign-in test hooks and must never mint a password-reset code.
 */
@Component
public class PasswordResetStore {

  /** Three attempts per challenge, then a fifteen-minute lock — the OTP numbers. */
  public static final int MAX_ATTEMPTS = 3;

  public static final Duration LOCK = Duration.ofMinutes(15);
  public static final Duration CHALLENGE_TTL = Duration.ofMinutes(5);

  private static final String CHALLENGE = "csp:pwdreset:challenge:";
  private static final String LOCKOUT = "csp:pwdreset:lock:";

  private final StringRedisTemplate redis;
  private final boolean memoryMode;
  private final ConcurrentHashMap<UUID, MemoryChallenge> memoryChallenges =
      new ConcurrentHashMap<>();
  private final ConcurrentHashMap<String, Instant> memoryLocks = new ConcurrentHashMap<>();

  private record MemoryChallenge(
      UUID id,
      String username,
      String subject,
      String email,
      String codeHash,
      AtomicInteger attempts,
      Instant expiresAt) {}

  public PasswordResetStore(ObjectProvider<StringRedisTemplate> redisProvider, CspProperties props) {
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
   * A reset challenge: the officer it was issued for, pinned when it was made.
   *
   * <p>The username, subject and email are pinned here rather than re-derived at reset time,
   * because the configured accounts can change between "send me a code" and "here is the
   * code" — and a reset must land on the account the code was sent for, not whichever
   * account happens to hold that username now.
   */
  public record Challenge(
      UUID id, String username, String subject, String email, String codeHash, int attempts) {}

  public UUID create(String username, String subject, String email, String code) {
    var id = UUID.randomUUID();
    if (memoryMode) {
      var now = Instant.now();
      memoryChallenges.entrySet().removeIf(e -> e.getValue().expiresAt().isBefore(now));
      memoryChallenges.put(
          id,
          new MemoryChallenge(
              id, username, subject, email, sha256(code), new AtomicInteger(0), now.plus(CHALLENGE_TTL)));
      return id;
    }

    var fields = new java.util.HashMap<String, String>();
    fields.put("username", username);
    fields.put("subject", subject);
    fields.put("email", email == null ? "" : email);
    fields.put("codeHash", sha256(code));
    fields.put("attempts", "0");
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
              entry.username(),
              entry.subject(),
              entry.email(),
              entry.codeHash(),
              entry.attempts().get()));
    }

    var hash = redis.opsForHash().entries(CHALLENGE + id);
    if (hash.isEmpty()) {
      return Optional.empty();
    }
    var email = (String) hash.get("email");
    return Optional.of(
        new Challenge(
            id,
            (String) hash.get("username"),
            (String) hash.get("subject"),
            email == null || email.isBlank() ? null : email,
            (String) hash.get("codeHash"),
            Integer.parseInt((String) hash.getOrDefault("attempts", "0"))));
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

  /** Locks are per username, so one officer's wrong codes never lock another's. */
  public void lock(String username) {
    var key = lockKey(username);
    if (memoryMode) {
      var now = Instant.now();
      memoryLocks.entrySet().removeIf(e -> e.getValue().isBefore(now));
      memoryLocks.put(key, now.plus(LOCK));
      return;
    }
    redis.opsForValue().set(LOCKOUT + key, "1", LOCK);
  }

  public boolean isLocked(String username) {
    var key = lockKey(username);
    if (memoryMode) {
      var until = memoryLocks.get(key);
      if (until == null) {
        return false;
      }
      if (until.isBefore(Instant.now())) {
        memoryLocks.remove(key, until);
        return false;
      }
      return true;
    }
    return Boolean.TRUE.equals(redis.hasKey(LOCKOUT + key));
  }

  private static String lockKey(String username) {
    return username == null ? "" : username.trim().toLowerCase(java.util.Locale.ROOT);
  }

  /** Constant-time, so a wrong code cannot be found by timing the reply. */
  public static boolean matches(String storedHash, String code) {
    return OtpStore.matches(storedHash, code);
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
