package ng.csp.api.identity.api;

import java.util.UUID;
import ng.csp.api.identity.Role;
import ng.csp.api.identity.SessionUser;
import org.springframework.security.oauth2.jwt.Jwt;

/** Mints member verification sessions. Verification is Spring Security's resource server. */
public interface TokenService {

  String CLAIM_ROLE = "role";
  String CLAIM_MEMBER_ID = "memberId";
  String CLAIM_SPONSOR_ID = "sponsorId";
  String CLAIM_DEVICE_ID = "deviceId";
  /**
   * Tokens are distinguished by a claim and checked on use. The only kind this
   * service mints is "access" — a verification session, minutes long — and a
   * token of any other kind presented as one is refused by {@link #sessionOf}.
   */
  String CLAIM_KIND = "kind";

  /**
   * A member verification session (final design Appendix B.1).
   *
   * <p>Minutes, bound to one member, no refresh token. The access token is the
   * session: when it expires the member verifies again, which is the point —
   * a member never holds a credential that outlives the few minutes they are
   * using the scheme. The token kind stays "access" so the resource server
   * and the role mapping treat it like any other access token; the short TTL
   * and the absence of a refresh token are what make it a verification
   * session rather than a sign-in.
   */
  record Verification(String accessToken, long expiresIn, String memberId) {}

  Verification issueVerification(SessionUser user);

  /** Reads a verified token back into a session, rejecting the wrong kind. */
  static SessionUser sessionOf(Jwt jwt, String expectedKind) {
    if (!expectedKind.equals(jwt.getClaimAsString(CLAIM_KIND))) {
      return null;
    }
    return new SessionUser(
        UUID.fromString(jwt.getSubject()),
        Role.fromWire(jwt.getClaimAsString(CLAIM_ROLE)),
        uuid(jwt.getClaimAsString(CLAIM_MEMBER_ID)),
        uuid(jwt.getClaimAsString(CLAIM_SPONSOR_ID)),
        jwt.getClaimAsString(CLAIM_DEVICE_ID));
  }

  private static UUID uuid(String value) {
    return value == null || value.isBlank() ? null : UUID.fromString(value);
  }
}
