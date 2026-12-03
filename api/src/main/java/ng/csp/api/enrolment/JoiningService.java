package ng.csp.api.enrolment;

import java.security.SecureRandom;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import ng.csp.api.auth.AuthService;
import ng.csp.api.auth.Role;
import ng.csp.api.auth.SessionUser;
import ng.csp.api.auth.TokenService;
import ng.csp.api.config.CspProperties;
import ng.csp.api.config.RlsScope;
import ng.csp.api.domain.Nin;
import ng.csp.api.integration.Comms;
import ng.csp.api.integration.IntegrationException;
import ng.csp.api.integration.IppisPayroll;
import ng.csp.api.integration.Nimc;
import ng.csp.api.integration.NinVerification;
import ng.csp.api.auth.OtpStore;
import ng.csp.api.web.ApiException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/**
 * Joining the scheme, the way the design has it (final design §4.2).
 *
 * <p>Five steps, self-service, no accounts:
 *
 * <ol>
 *   <li><b>Identify.</b> The worker enters their NIN or service number.
 *   <li><b>Resolve.</b> The scheme looks them up in the source (the IPPIS
 *       payroll record, §11) and shows the matched record for confirmation.
 *   <li><b>Verify.</b> A one-time code goes to the phone on record.
 *   <li><b>Confirm and consent.</b> One screen shows what was loaded, from
 *       where, what it will be used for, the contribution, the benefit, and
 *       the deduction mandate — and the worker explicitly agrees. This screen
 *       is the NDPA consent record.
 *   <li><b>Enrol.</b> CSP-ID issued, tier set, beneficiaries nominated, and
 *       the mandate joins the next payroll batch.
 * </ol>
 *
 * <p>Enrolment is member self-service plus HR-assisted joining as the
 * fallback (§4.3): a worker with no phone on record, or a record that does
 * not resolve cleanly, joins in person at their MDA, and an HR officer
 * records the consent as {@code assisted}.
 *
 * <p>Nothing here enrols anyone without a consent record. The consent step
 * writes the row; the enrol step names it, and {@link EnrolmentService}
 * refuses to proceed without one. Consent before mandate, enforced.
 *
 * <p>Every step runs unscoped and enforces its own scoping instead: before
 * verification the joining id is the bearer (an unguessable UUID minted at
 * resolve time), and after verification the session is bound to the resolved
 * member id (Appendix B.1) and every step checks the two agree.
 */
@Service
public class JoiningService {

  private static final Logger log = LoggerFactory.getLogger(JoiningService.class);

  /**
   * How closely a name must match before the worker proceeds without a human
   * looking.
   *
   * <p>80, not 70: the mock verifier scores a known spelling variant
   * (Mohammed/Muhammad) at 72 — "the same person, most likely, but not
   * certain enough to pass without a human looking" — and the demo's planted
   * mismatch case is exactly that score, so the bar has to sit above it. An
   * exact match scores 100 and passes; anything less goes to the review
   * queue. Never a hard fail on name alone (§4.3).
   *
   * <p>Deliberately not the same number as {@link EnrolmentService}'s
   * threshold: that one guards the sponsor-side check, this one guards the
   * worker-facing joining flow against the verifier's scoring.
   */
  private static final int NAME_MATCH_THRESHOLD = 80;

  private final JdbcClient db;
  private final IppisPayroll ippis;
  private final Nimc nimc;
  private final Optional<NinVerification> ninVerification;
  private final Nin nin;
  private final Comms comms;
  private final OtpStore otp;
  private final AuthService auth;
  private final TokenService tokens;
  private final CspProperties props;
  private final EnrolmentService enrolment;
  private final ObjectMapper json;
  private final SecureRandom random = new SecureRandom();

  public JoiningService(
      JdbcClient db,
      IppisPayroll ippis,
      Nimc nimc,
      Optional<NinVerification> ninVerification,
      Nin nin,
      Comms comms,
      OtpStore otp,
      AuthService auth,
      TokenService tokens,
      CspProperties props,
      EnrolmentService enrolment,
      ObjectMapper json) {
    this.db = db;
    this.ippis = ippis;
    this.nimc = nimc;
    this.ninVerification = ninVerification;
    this.nin = nin;
    this.comms = comms;
    this.otp = otp;
    this.auth = auth;
    this.tokens = tokens;
    this.props = props;
    this.enrolment = enrolment;
    this.json = json;
  }

  // ── Records on the wire ────────────────────────────────────────────────────

  public record Resolved(
      UUID joiningId,
      UUID memberId,
      String fullName,
      String mda,
      String grade,
      String maskedPhone,
      boolean needsReview,
      String reviewReason,
      String status,
      String cspId) {}

  public record Challenge(UUID challengeId, long expiresIn, String devCode) {}

  public record Verified(String accessToken, long expiresIn, UUID memberId, String cspId) {}

  public record TierOption(
      String tierId,
      String name,
      long contributionMinor,
      long benefitMinor,
      Long takeHomeMinor,
      boolean recommended) {}

  public record ConsentPreview(
      String fullName,
      String mda,
      String grade,
      Long grossPayMonthlyMinor,
      String source,
      String recommendedTierId,
      List<TierOption> tiers) {}

  public record Consented(
      UUID consentRecordId, String tierId, long contributionMinor, long benefitMinor) {}

  public record ReviewItem(
      UUID profileId,
      String fullName,
      String mda,
      String grade,
      String reviewNote,
      Instant retrievedAt) {}

  /**
   * Where a joining stands, for resuming it.
   *
   * <p>{@code status} is the member's status when a member is resolved (invited, enrolled,
   * declined, exited), {@code under_review} while the record waits for HR, {@code rejected} when
   * HR turned the case away, and {@code unresolved} when no member was resolved and no review is
   * open. {@code reviewReason} is the queue's reason — a name mismatch, a missing invitation —
   * or null when there is none.
   */
  public record JoiningStatus(
      UUID joiningId,
      String status,
      UUID memberId,
      boolean needsReview,
      String reviewReason) {}

  /** The consent record a joining made, read back with the tier it authorised. */
  public record ConsentReadBack(
      UUID consentRecordId,
      String tierId,
      Long contributionMinor,
      Long benefitMinor,
      Instant consentedAt,
      String method) {}

  private record MemberRow(
      UUID id,
      String cspId,
      UUID sponsorId,
      String serviceNo,
      String fullName,
      String grade,
      String msisdn,
      String mda,
      String status) {}

  private record ProfileRow(
      UUID id,
      UUID memberId,
      String fullName,
      LocalDate dateOfBirth,
      String grade,
      String mda,
      Long grossPayMonthlyMinor,
      String phone,
      String reviewStatus,
      String reviewNote) {}

  private record TierRow(String tierId, String name, long contributionMinor, long benefitMinor) {}

  // ── Step 1 + 2: identify and resolve ───────────────────────────────────────

  /**
   * Look the worker up in the source and snapshot what it returned.
   *
   * <p>The snapshot is a {@code source_profiles} row and its id is the joining
   * id the rest of the flow carries. Nothing is resolved twice: the consent
   * screen shows what this lookup returned, and the audit trail can point at
   * it.
   *
   * <p>A lookup that does not resolve cleanly does not fail the worker. It
   * goes to the manual-review queue with a reason, and the worker is told
   * what is happening and what to bring (§4.3).
   */
  @Transactional
  public Resolved identify(String identifier) {
    var id = identifier == null ? "" : identifier.trim();
    if (id.isBlank()) {
      throw ApiException.badRequest("Enter your NIN or your service number.");
    }

    var lookup = resolve(id, "joining");
    if (lookup.entry() == null) {
      var profileId = saveProfile(null, null, null, null, null, null, null, "pending_review",
          lookup.problem());
      audit(null, "member", null, "joining_no_match", null,
          Map.of("joiningId", profileId.toString(), "method", lookup.method()));
      return new Resolved(profileId, null, null, null, null, null, true,
          lookup.problem(), null, null);
    }

    var e = lookup.entry();
    // The payroll record carries the service number, so the invitation is
    // found by service number on every route. A raw-NIN identify also tries
    // the NIN itself, for a worker who has transferred between MDAs (§4.1:
    // the NIN is the stable key; the service number is not).
    var member = findMemberByServiceNo(e.serviceNo(), e.mda());
    if (member.isEmpty() && "nin".equals(lookup.method())) {
      member = findMemberByNin(id);
    }
    if (member.isEmpty()) {
      var profileId = saveProfile(null, e, "pending_review", "not_invited");
      audit(null, "member", null, "joining_no_invitation", null,
          Map.of("joiningId", profileId.toString(), "serviceNo", e.serviceNo()));
      return new Resolved(profileId, null, e.fullName(), e.mda(), e.grade(),
          maskPhone(e.phone()), true, "not_invited", null, null);
    }

    var m = member.get();
    if ("enrolled".equals(m.status())) {
      var profileId = saveProfile(m.id(), e, "none", null);
      return new Resolved(profileId, m.id(), m.fullName(), m.mda(), m.grade(),
          maskPhone(m.msisdn()), false, null, "enrolled", m.cspId());
    }
    if ("exited".equals(m.status())) {
      var profileId = saveProfile(m.id(), e, "pending_review", "membership_ended");
      return new Resolved(profileId, m.id(), m.fullName(), m.mda(), m.grade(),
          maskPhone(m.msisdn()), true, "membership_ended", "exited", m.cspId());
    }

    var profileId = saveProfile(m.id(), e,
        lookup.problem() == null ? "none" : "pending_review", lookup.problem());
    audit(null, "member", m.sponsorId(), "joining_identified", m.id().toString(),
        Map.of("joiningId", profileId.toString(), "method", lookup.method(),
            "review", lookup.problem() != null));
    return new Resolved(profileId, m.id(), m.fullName(), m.mda(), m.grade(),
        maskPhone(m.msisdn()), lookup.problem() != null, lookup.problem(), m.status(), m.cspId());
  }

  /** What step 1 found: the payroll record, how it was looked up, and any review reason. */
  private record Lookup(IppisPayroll.PayrollRecord entry, String method, String problem) {}

  /**
   * Resolve one identifier against the source (§4.2 step 2).
   *
   * <p>Three shapes of identifier, two NIN routes (§4.1): an 11-digit NIN goes
   * to the licensed-aggregator check ({@link Nimc}) with the number tokenised
   * to a reference first, so the raw number never reaches the payroll lookup;
   * a 16-character vNIN token goes to the consent-based check
   * ({@link NinVerification}) — the token IS the reference. Anything else is
   * a service number. A lookup that does not resolve, or a check that does
   * not agree, comes back as a review reason rather than a failure (§4.3).
   */
  private Lookup resolve(String id, String subjectPrefix) {
    if (id.matches("\\d{11}")) {
      // The reference as the roster carries it: in the demo that is the
      // 11-digit test value itself (roster.csv's nin_ref column), and the
      // mock matches on it. The number is never stored or logged by either
      // side — the roster bean tokenises it to the HMAC before matching, and
      // the mock logs only the subject.
      var entry = ippis.findByNinRef(id, subjectPrefix + ":" + hashFor(id));
      if (entry.isEmpty()) {
        return new Lookup(null, "nin", "no_match_nin");
      }
      return new Lookup(entry.get(), "nin", nimcCheck(id, entry.get()));
    }
    if (id.length() == 16) {
      var entry = ippis.findByNinRef(id, subjectPrefix + ":" + subjectFor(id));
      if (entry.isEmpty()) {
        return new Lookup(null, "vnin", "no_match_nin");
      }
      if (ninVerification.isEmpty()) {
        // No consent-based verifier is wired in this mode: a token that
        // cannot be checked against NIMC goes to review rather than being
        // waved through on the payroll match alone.
        return new Lookup(entry.get(), "vnin", "vnin_unavailable");
      }
      return new Lookup(entry.get(), "vnin", vninCheck(id, entry.get()));
    }
    var entry = ippis.findByServiceNo(id, subjectPrefix + ":" + subjectFor(id));
    if (entry.isEmpty()) {
      return new Lookup(null, "service_no", "no_match_service_no");
    }
    return new Lookup(entry.get(), "service_no", null);
  }

  /**
   * The NIMC half of resolve, aggregator route.
   *
   * <p>Returns the review reason, or null when the record agrees. A name that
   * only fuzzily matches and a date of birth that disagrees both go to the
   * queue — fuzzy matching plus date-of-birth agreement, never a hard fail
   * on name alone.
   */
  private String nimcCheck(String rawNin, IppisPayroll.PayrollRecord e) {
    Nimc.Verification answer;
    try {
      answer = nimc.verify(rawNin, e.fullName(), e.dob(), "joining:" + hashFor(rawNin));
    } catch (IntegrationException.Refused refused) {
      return "nin_not_found";
    } catch (IntegrationException.Unavailable unavailable) {
      throw ApiException.serviceUnavailable(
          "NIMC is not answering at the moment. Nothing has been saved — try again shortly.");
    }
    if (!answer.found()) {
      return "nin_not_found";
    }
    if (!answer.dobMatches()) {
      return "dob_mismatch";
    }
    if (answer.nameScore() < NAME_MATCH_THRESHOLD) {
      return "name_mismatch";
    }
    return null;
  }

  /**
   * The NIMC half of resolve, NINAuth route.
   *
   * <p>Same outcomes as {@link #nimcCheck} — the token resolves to a person,
   * and the name and date of birth agree with the payroll record — so a
   * worker is never hard-failed on name alone whichever route they came in
   * by (§4.3).
   */
  private String vninCheck(String token, IppisPayroll.PayrollRecord e) {
    NinVerification.Verification answer;
    try {
      answer =
          ninVerification
              .orElseThrow()
              .verifyVnin(token, e.fullName(), e.dob(), "joining:" + subjectFor(token));
    } catch (IntegrationException.Refused refused) {
      return "nin_not_found";
    } catch (IntegrationException.Unavailable unavailable) {
      throw ApiException.serviceUnavailable(
          "NIMC is not answering at the moment. Nothing has been saved — try again shortly.");
    }
    if (!answer.found()) {
      return "nin_not_found";
    }
    if (!answer.dobMatches()) {
      return "dob_mismatch";
    }
    if (answer.nameScore() < NAME_MATCH_THRESHOLD) {
      return "name_mismatch";
    }
    return null;
  }

  // ── Step 3: verify ─────────────────────────────────────────────────────────

  /**
   * Send the one-time code to the phone on record.
   *
   * <p>The code goes only to a number the source record holds. A member with
   * no phone on record cannot be verified this way — that is the HR-assisted
   * path, in person at their MDA, not a code to a number somebody typed in.
   *
   * <p>This is the general member verification of Appendix B.1, not only the
   * joining step: an enrolled member runs the same identify → resolve →
   * verify to open a fresh short-lived session and goes straight in. The
   * consent and enrolment steps below are the joining-only part, and they
   * still refuse somebody who is already a member.
   */
  @Transactional
  public Challenge sendCode(UUID joiningId) {
    var profile = loadProfile(joiningId);
    if ("pending_review".equals(profile.reviewStatus())) {
      throw ApiException.conflict(
          "under_review",
          "This record is with your HR officer for a check. They will tell you what to bring.");
    }
    var member = loadMember(profile.memberId());
    if (member == null) {
      throw ApiException.conflict(
          "not_invited",
          "There is no invitation for this record yet. Ask your HR officer to invite you.");
    }
    if (member.msisdn() == null || member.msisdn().isBlank()) {
      throw ApiException.conflict(
          "no_phone_on_record",
          "There is no phone number on your record. Join with HR at your MDA instead — "
              + "they will verify you in person.");
    }

    var code = props.otp().fixedCode() != null ? props.otp().fixedCode() : randomCode();
    var challengeId = otp.create(member.msisdn(), code, member.id());
    try {
      comms.sendOtp(member.msisdn(), code, challengeId.toString());
    } catch (RuntimeException e) {
      log.warn("could not send the joining code for {}: {}", joiningId, e.getMessage());
    }
    audit(null, "member", member.sponsorId(), "verification_code_sent", member.id().toString(),
        Map.of("joiningId", joiningId.toString()));
    return new Challenge(challengeId, OtpStore.CHALLENGE_TTL.toSeconds(),
        props.otp().echo() ? code : null);
  }

  /**
   * Exchange the code for a short-lived verification session.
   *
   * <p>Minutes, bound to this one member, no refresh token (Appendix B.1).
   * The session permits viewing and confirming this member's data and nobody
   * else's — every later step checks the token's member against the joining
   * record.
   */
  @Transactional
  public Verified verifyCode(UUID joiningId, UUID challengeId, String code) {
    var profile = loadProfile(joiningId);
    var challenge = auth.verifyChallenge(challengeId, code);
    if (profile.memberId() == null || !profile.memberId().equals(challenge.aboutMemberId())) {
      throw ApiException.unauthorized("That code was not sent for this record.");
    }
    var member = loadMember(profile.memberId());
    var session = new SessionUser(member.id(), Role.MEMBER, member.id(), null, null);
    var issued = tokens.issueVerification(session);
    audit(null, "member", member.sponsorId(), "member_verified", member.id().toString(),
        Map.of("joiningId", joiningId.toString(), "method", "one_time_code"));
    return new Verified(issued.accessToken(), issued.expiresIn(), member.id(), member.cspId());
  }

  /**
   * Where this joining stands, for resuming it.
   *
   * <p>A pure read: it creates no session and mints no token. The joining id is the bearer here,
   * as on the code step — an unguessable UUID minted at resolve time — and what comes back is
   * the status, not the record: no name, no phone, nothing to reuse.
   */
  public JoiningStatus status(UUID joiningId) {
    var profile = loadProfile(joiningId);
    var needsReview = "pending_review".equals(profile.reviewStatus());
    String status;
    if (needsReview) {
      status = "under_review";
    } else if ("rejected".equals(profile.reviewStatus())) {
      status = "rejected";
    } else if (profile.memberId() != null) {
      var member = loadMember(profile.memberId());
      status = member == null ? "unresolved" : member.status();
    } else {
      status = "unresolved";
    }
    return new JoiningStatus(
        joiningId, status, profile.memberId(), needsReview, profile.reviewNote());
  }

  // ── Step 4: confirm and consent ────────────────────────────────────────────

  /**
   * What the consent screen shows: what was loaded, from where, the tiers
   * with their own numbers, and the recommended tier for this grade.
   *
   * <p>The take-home figure is the pay on record less the contribution. Where
   * the source supplied no pay figure it is absent rather than invented —
   * the worker still sees the contribution and the benefit, which are the
   * figures the mandate commits them to.
   */
  public ConsentPreview consentPreview(UUID joiningId, SessionUser session) {
    var profile = loadProfile(joiningId);
    var memberId = requireJoiningMember(profile, session);
    var member = loadMember(memberId);
    var tiers = activeTiers();
    var recommended = recommendTier(member.grade());
    var options =
        tiers.stream()
            .map(
                t ->
                    new TierOption(
                        t.tierId(),
                        t.name(),
                        t.contributionMinor(),
                        t.benefitMinor(),
                        profile.grossPayMonthlyMinor() == null
                            ? null
                            : profile.grossPayMonthlyMinor() - t.contributionMinor(),
                        t.tierId().equals(recommended)))
            .toList();
    return new ConsentPreview(
        member.fullName(), member.mda(), member.grade(), profile.grossPayMonthlyMinor(),
        "IPPIS", recommended, options);
  }

  /**
   * The consent record itself: scope, method, timestamp, artefact.
   *
   * <p>The artefact is the joining lookup that was verified — the receipt, not
   * the NIN. A member who has not been verified cannot reach this step: the
   * session is the proof, and the check below is what makes that true.
   */
  @Transactional
  public Consented consent(UUID joiningId, SessionUser session, String tierId) {
    var profile = loadProfile(joiningId);
    var memberId = requireJoiningMember(profile, session);
    var member = loadMember(memberId);
    if ("enrolled".equals(member.status())) {
      throw ApiException.conflict("already_enrolled", "You are already a member.");
    }
    var tier = activeTier(tierId);
    if (profile.grossPayMonthlyMinor() != null
        && tier.contributionMinor() >= profile.grossPayMonthlyMinor()) {
      // The net-pay floor is an open decision (§13 Q4); the one floor Phase 1
      // can enforce is that a deduction cannot take more than the pay on
      // record. A tier that fails even that is not offered as a choice.
      throw ApiException.badRequest(
          "That tier costs more than the pay on your record. Choose a lower tier.");
    }
    var consentId =
        recordConsent(memberId, tierId, "one_time_code", "joining:" + joiningId, null);
    audit(null, "member", member.sponsorId(), "consent_given", member.id().toString(),
        Map.of(
            "joiningId", joiningId.toString(),
            "consentId", consentId.toString(),
            "tier", tierId,
            "method", "one_time_code"));
    return new Consented(consentId, tierId, tier.contributionMinor(), tier.benefitMinor());
  }

  /**
   * Read back the consent record this joining made.
   *
   * <p>The record this joining's consent step wrote — found by its artefact, {@code
   * joining:<joiningId>}, latest first. The tier and its figures come from the mandate that
   * consent authorised: a consent record itself names no tier, so before enrolment creates the
   * mandate those three are null rather than invented — the consent step's own response already
   * gave the worker the figures, and this read-back is the record, not a second offer.
   */
  public ConsentReadBack consentRecord(UUID joiningId, SessionUser session) {
    var profile = loadProfile(joiningId);
    var memberId = requireJoiningMember(profile, session);
    return RlsScope.runUnscoped(
        () ->
            db.sql(
                    """
                    SELECT c.id, c.given_at, c.method::text AS method, md.tier_id,
                           t.monthly_contribution_minor, t.benefit_amount_minor
                      FROM consent_records c
                      LEFT JOIN mandates md ON md.authorisation_ref = c.id
                      LEFT JOIN tiers t ON t.tier_id = md.tier_id
                     WHERE c.member_id = :m AND c.artefact_ref = :artefact
                     ORDER BY c.given_at DESC
                     LIMIT 1
                    """)
                .param("m", memberId)
                .param("artefact", "joining:" + joiningId)
                .query(
                    (rs, n) ->
                        new ConsentReadBack(
                            rs.getObject("id", UUID.class),
                            rs.getString("tier_id"),
                            rs.getObject("monthly_contribution_minor", Long.class),
                            rs.getObject("benefit_amount_minor", Long.class),
                            rs.getObject("given_at", Instant.class),
                            rs.getString("method")))
                .optional()
                .orElseThrow(
                    () ->
                        ApiException.notFound(
                            "No consent record for this joining yet. Consent comes before enrolment.")));
  }

  /**
   * Record a consent for a member.
   *
   * <p>Used by the self-service flow (method {@code one_time_code}) and by
   * HR-assisted joining (method {@code assisted}, with the officer's identity
   * in {@code givenBy}). The scope is always the full three: identity
   * verification, the payroll deduction mandate, and benefit administration —
   * a consent that does not cover the mandate cannot authorise one.
   */
  @Transactional
  public UUID recordConsent(
      UUID memberId, String tierId, String method, String artefactRef, UUID givenBy) {
    activeTier(tierId);
    return db.sql(
                """
                INSERT INTO consent_records
                  (member_id, scope, method, artefact_ref, given_by)
                VALUES (:m,
                        ARRAY['identity_verification', 'payroll_deduction', 'benefit_administration']::text[],
                        CAST(:method AS consent_method), :artefact, :by)
                RETURNING id
                """)
        .param("m", memberId)
        .param("method", method)
        .param("artefact", artefactRef)
        .param("by", givenBy)
        .query(UUID.class)
        .single();
  }

  // ── Step 5: enrol ──────────────────────────────────────────────────────────

  /**
   * Enrol, on the back of the consent record this joining produced.
   *
   * <p>The consent record is named, not implied: {@link EnrolmentService}
   * loads it, checks it belongs to this member and carries the payroll
   * deduction scope, and refuses without it.
   */
  public EnrolmentService.Enrolled enrol(
      UUID joiningId,
      SessionUser session,
      String tierId,
      UUID consentRecordId,
      List<EnrolmentService.NewBeneficiary> beneficiaries) {
    var profile = loadProfile(joiningId);
    var memberId = requireJoiningMember(profile, session);
    return enrolment.enrol(memberId, tierId, consentRecordId, beneficiaries);
  }

  // ── Declining ──────────────────────────────────────────────────────────────

  /**
   * Record a decline. They are not chased, and they can join at the next
   * enrolment window (§4.3). Declining changes nothing about their
   * employment, pay, or statutory cover.
   */
  @Transactional
  public String decline(UUID joiningId, SessionUser session) {
    var profile = loadProfile(joiningId);
    var memberId = requireJoiningMember(profile, session);
    var member = loadMember(memberId);
    if ("enrolled".equals(member.status())) {
      throw ApiException.conflict("already_enrolled", "You are already a member.");
    }
    db.sql("UPDATE members SET status = 'declined' WHERE id = :id AND status IN ('invited', 'declined')")
        .param("id", memberId)
        .update();
    audit(null, "member", member.sponsorId(), "invitation_declined", member.id().toString(),
        Map.of("joiningId", joiningId.toString()));
    return "declined";
  }

  // ── HR-assisted joining ────────────────────────────────────────────────────

  /**
   * Join in person at the MDA (§4.3).
   *
   * <p>The officer verifies the worker with documents, the consent is
   * recorded as {@code assisted} with the officer's identity on it, and the
   * enrolment runs on the same consent-gated path as self-service. There is
   * no officer-only enrolment that skips consent.
   */
  @Transactional
  public EnrolmentService.Enrolled assistedEnrol(
      UUID sponsorId,
      SessionUser admin,
      String nin,
      String serviceNo,
      String tierId,
      List<EnrolmentService.NewBeneficiary> beneficiaries) {
    var id =
        (nin != null && !nin.isBlank())
            ? nin.trim()
            : (serviceNo != null ? serviceNo.trim() : "");
    if (id.isBlank()) {
      throw ApiException.badRequest("Give a NIN or a service number.");
    }
    // The payroll record is resolved first — it carries the service number
    // the invitation was loaded under, on every route including a vNIN token,
    // which has no raw NIN to look a member up by.
    var lookup = resolve(id, "assisted");
    if (lookup.entry() == null) {
      throw ApiException.notFound(
          "No payroll record for this worker. Invite them first, "
              + "or send the case to the review queue.");
    }
    var e = lookup.entry();
    var member =
        findMemberByServiceNo(e.serviceNo(), sponsorName(sponsorId))
            .or(
                () ->
                    "nin".equals(lookup.method())
                        ? findMemberByNin(id)
                        : Optional.empty())
            .filter(m -> m.sponsorId().equals(sponsorId))
            .orElseThrow(
                () ->
                    ApiException.notFound(
                        "No roster record for this worker at your MDA. Invite them first, "
                            + "or send the case to the review queue."));
    if ("enrolled".equals(member.status())) {
      throw ApiException.conflict(
          "already_enrolled", "This worker is already a member.");
    }
    saveProfile(member.id(), e, "none", null);
    var consentId =
        recordConsent(member.id(), tierId, "assisted", "assisted:" + admin.userId(), admin.userId());
    var enrolled = enrolment.enrol(member.id(), tierId, consentId, beneficiaries);
    audit(admin.userId(), admin.role().wire(), sponsorId, "assisted_enrolment",
        member.id().toString(),
        Map.of("consentId", consentId.toString(), "tier", tierId, "method", "assisted"));
    return enrolled;
  }

  // ── The manual-review queue ────────────────────────────────────────────────

  /** The cases waiting for an HR officer at one MDA, oldest first. */
  public List<ReviewItem> listReviews(UUID sponsorId) {
    var mda = sponsorName(sponsorId);
    return RlsScope.runUnscoped(
        () ->
            db.sql(
                    """
                    SELECT id, full_name, mda, grade, review_note, retrieved_at
                      FROM source_profiles
                     WHERE review_status = 'pending_review' AND mda = :mda
                     ORDER BY retrieved_at
                    """)
                .param("mda", mda)
                .query(
                    (rs, n) ->
                        new ReviewItem(
                            rs.getObject("id", UUID.class),
                            rs.getString("full_name"),
                            rs.getString("mda"),
                            rs.getString("grade"),
                            rs.getString("review_note"),
                            rs.getObject("retrieved_at", Instant.class)))
                .list());
  }

  /**
   * Resolve a review case.
   *
   * <p>{@code cleared} means the officer verified the worker with documents
   * and the worker can now identify again and proceed; {@code rejected} turns
   * the case away with the reason in the note. Either way the decision and
   * the officer behind it are on the audit trail.
   */
  @Transactional
  public ReviewItem resolveReview(
      UUID sponsorId, SessionUser admin, UUID profileId, String decision, String note) {
    if (!"cleared".equals(decision) && !"rejected".equals(decision)) {
      throw ApiException.badRequest("Decision is 'cleared' or 'rejected'.");
    }
    var profile = loadProfile(profileId);
    if (!"pending_review".equals(profile.reviewStatus())) {
      throw ApiException.conflict("not_pending", "This case is not waiting for a review.");
    }
    if (profile.mda() != null && !profile.mda().equals(sponsorName(sponsorId))) {
      throw ApiException.notFound("No such review case at your MDA.");
    }
    var status = "cleared".equals(decision) ? "resolved" : "rejected";
    RlsScope.runUnscoped(
        () ->
            db.sql(
                    """
                    UPDATE source_profiles
                       SET review_status = :s, review_note = :n,
                           reviewed_by = :by, reviewed_at = now()
                     WHERE id = :id
                    """)
                .param("s", status)
                .param("n", note)
                .param("by", admin.userId())
                .param("id", profileId)
                .update());
    audit(admin.userId(), admin.role().wire(), sponsorId, "review_resolved",
        profileId.toString(), Map.of("decision", decision, "note", note == null ? "" : note));
    var updated = loadProfile(profileId);
    return new ReviewItem(updated.id(), updated.fullName(), updated.mda(), updated.grade(),
        updated.reviewNote(), null);
  }

  // ── Tiers ──────────────────────────────────────────────────────────────────

  /**
   * A recommendation, not a quiz (§5).
   *
   * <p>One tier suggested by default from the worker's grade — keeping the
   * benefit meaningful while the contribution stays small relative to pay —
   * and the worker confirms it or picks another. Two optional questions move
   * the recommendation up or down a tier; those are not in Phase 1.
   */
  static String recommendTier(String grade) {
    if (grade == null) {
      return "standard";
    }
    var digits = grade.replaceAll("\\D", "");
    if (digits.isEmpty()) {
      return "standard";
    }
    var level = Integer.parseInt(digits);
    if (level <= 6) {
      return "basic";
    }
    if (level <= 12) {
      return "standard";
    }
    return "enhanced";
  }

  private List<TierRow> activeTiers() {
    return RlsScope.runUnscoped(
        () ->
            db.sql(
                    """
                    SELECT tier_id, name, monthly_contribution_minor, benefit_amount_minor
                      FROM tiers WHERE status = 'active' ORDER BY monthly_contribution_minor
                    """)
                .query(
                    (rs, n) ->
                        new TierRow(
                            rs.getString("tier_id"),
                            rs.getString("name"),
                            rs.getLong("monthly_contribution_minor"),
                            rs.getLong("benefit_amount_minor")))
                .list());
  }

  private TierRow activeTier(String tierId) {
    return RlsScope.runUnscoped(
        () ->
            db.sql(
                    """
                    SELECT tier_id, name, monthly_contribution_minor, benefit_amount_minor
                      FROM tiers WHERE tier_id = :t AND status = 'active'
                    """)
                .param("t", tierId)
                .query(
                    (rs, n) ->
                        new TierRow(
                            rs.getString("tier_id"),
                            rs.getString("name"),
                            rs.getLong("monthly_contribution_minor"),
                            rs.getLong("benefit_amount_minor")))
                .optional()
                .orElseThrow(() -> ApiException.badRequest("Unknown tier. Choose one of the tiers shown.")));
  }

  // ── Lookups ────────────────────────────────────────────────────────────────

  private ProfileRow loadProfile(UUID joiningId) {
    return RlsScope.runUnscoped(
        () ->
            db.sql(
                    """
                    SELECT id, member_id, full_name, date_of_birth, grade, mda,
                           gross_pay_monthly_minor, phone, review_status, review_note
                      FROM source_profiles WHERE id = :id
                    """)
                .param("id", joiningId)
                .query(
                    (rs, n) ->
                        new ProfileRow(
                            rs.getObject("id", UUID.class),
                            rs.getObject("member_id", UUID.class),
                            rs.getString("full_name"),
                            rs.getObject("date_of_birth", LocalDate.class),
                            rs.getString("grade"),
                            rs.getString("mda"),
                            rs.getObject("gross_pay_monthly_minor", Long.class),
                            rs.getString("phone"),
                            rs.getString("review_status"),
                            rs.getString("review_note")))
                .optional()
                .orElseThrow(() -> ApiException.notFound("No such joining record. Start again.")));
  }

  private MemberRow loadMember(UUID memberId) {
    if (memberId == null) {
      return null;
    }
    return RlsScope.runUnscoped(
        () ->
            db.sql(
                    """
                    SELECT id, csp_id, sponsor_id, service_no, full_name, grade, msisdn, mda,
                           status::text AS status
                      FROM members WHERE id = :id
                    """)
                .param("id", memberId)
                .query(
                    (rs, n) ->
                        new MemberRow(
                            rs.getObject("id", UUID.class),
                            rs.getString("csp_id"),
                            rs.getObject("sponsor_id", UUID.class),
                            rs.getString("service_no"),
                            rs.getString("full_name"),
                            rs.getString("grade"),
                            rs.getString("msisdn"),
                            rs.getString("mda"),
                            rs.getString("status")))
                .optional()
                .orElse(null));
  }

  private Optional<MemberRow> findMemberByNin(String rawNin) {
    return RlsScope.runUnscoped(
        () ->
            db.sql(
                    """
                    SELECT id, csp_id, sponsor_id, service_no, full_name, grade, msisdn, mda,
                           status::text AS status
                      FROM members WHERE nin_hmac = :h
                    """)
                .param("h", nin.hmac(rawNin))
                .query(
                    (rs, n) ->
                        new MemberRow(
                            rs.getObject("id", UUID.class),
                            rs.getString("csp_id"),
                            rs.getObject("sponsor_id", UUID.class),
                            rs.getString("service_no"),
                            rs.getString("full_name"),
                            rs.getString("grade"),
                            rs.getString("msisdn"),
                            rs.getString("mda"),
                            rs.getString("status")))
                .optional());
  }

  private Optional<MemberRow> findMemberByServiceNo(String serviceNo, String mda) {
    return RlsScope.runUnscoped(
        () ->
            db.sql(
                    """
                    SELECT m.id, m.csp_id, m.sponsor_id, m.service_no, m.full_name, m.grade,
                           m.msisdn, m.mda, m.status::text AS status
                      FROM members m JOIN sponsors s ON s.id = m.sponsor_id
                     WHERE m.service_no = :no AND s.name = :mda
                    """)
                .param("no", serviceNo)
                .param("mda", mda)
                .query(
                    (rs, n) ->
                        new MemberRow(
                            rs.getObject("id", UUID.class),
                            rs.getString("csp_id"),
                            rs.getObject("sponsor_id", UUID.class),
                            rs.getString("service_no"),
                            rs.getString("full_name"),
                            rs.getString("grade"),
                            rs.getString("msisdn"),
                            rs.getString("mda"),
                            rs.getString("status")))
                .optional());
  }

  private String sponsorName(UUID sponsorId) {
    return RlsScope.runUnscoped(
        () ->
            db.sql("SELECT name FROM sponsors WHERE id = :id")
                .param("id", sponsorId)
                .query(String.class)
                .optional()
                .orElseThrow(() -> ApiException.badRequest("No such sponsor.")));
  }

  /** The snapshot this lookup returned, kept exactly as the source gave it. */
  private UUID saveProfile(
      UUID memberId, IppisPayroll.PayrollRecord e, String reviewStatus, String reviewNote) {
    return saveProfile(memberId, e == null ? null : e.fullName(),
        e == null ? null : e.dob(), e == null ? null : e.grade(),
        e == null ? null : e.mda(),
        // The payroll record reports zero when it holds no pay figure; the
        // snapshot stores that as unknown rather than a zero pay.
        e == null || e.grossPayMonthlyMinor() == 0 ? null : e.grossPayMonthlyMinor(),
        e == null ? null : e.phone(), reviewStatus, reviewNote);
  }

  private UUID saveProfile(
      UUID memberId,
      String fullName,
      LocalDate dateOfBirth,
      String grade,
      String mda,
      Long grossPayMonthlyMinor,
      String phone,
      String reviewStatus,
      String reviewNote) {
    return RlsScope.runUnscoped(
        () ->
            db.sql(
                    """
                    INSERT INTO source_profiles
                      (source, member_id, full_name, date_of_birth, grade, mda,
                       gross_pay_monthly_minor, phone, review_status, review_note)
                    VALUES ('IPPIS', :m, :n, :dob, :g, :mda, :pay, :phone, :rs, :note)
                    RETURNING id
                    """)
                .param("m", memberId)
                .param("n", fullName)
                .param("dob", dateOfBirth)
                .param("g", grade)
                .param("mda", mda)
                .param("pay", grossPayMonthlyMinor)
                .param("phone", phone)
                .param("rs", reviewStatus)
                .param("note", reviewNote)
                .query(UUID.class)
                .single());
  }

  // ── helpers ────────────────────────────────────────────────────────────────

  /**
   * The session must be the member this joining is about. The token binds to
   * one member id (Appendix B.1); a token for anybody else is refused here,
   * not by a filter somebody can forget.
   */
  private UUID requireJoiningMember(ProfileRow profile, SessionUser session) {
    var memberId = session.requireMemberId();
    if (profile.memberId() == null || !profile.memberId().equals(memberId)) {
      throw ApiException.forbidden("This joining record is not yours.");
    }
    return memberId;
  }

  private String randomCode() {
    return "%06d".formatted(random.nextInt(1_000_000));
  }

  /** A stable, non-reversible handle for the replay log's subject. Never the NIN. */
  private String hashFor(String normalised) {
    return java.util.HexFormat.of().formatHex(nin.hmac(normalised), 0, 6);
  }

  /** A stable handle for a service number in the replay log's subject. */
  private static String subjectFor(String identifier) {
    try {
      var digest = java.security.MessageDigest.getInstance("SHA-256");
      return java.util.HexFormat.of()
          .formatHex(digest.digest(identifier.getBytes(java.nio.charset.StandardCharsets.UTF_8)), 0, 6);
    } catch (Exception e) {
      throw new IllegalStateException("SHA-256 unavailable", e);
    }
  }

  /** "+234 803 •• •• 214" — enough to recognise the number, not enough to reuse it. */
  static String maskPhone(String msisdn) {
    if (msisdn == null || msisdn.isBlank()) {
      return null;
    }
    var digits = msisdn.replaceAll("\\D", "");
    if (digits.startsWith("234") && digits.length() == 13) {
      return "+234 " + digits.substring(3, 6) + " •• •• " + digits.substring(10);
    }
    return "•• •• " + digits.substring(Math.max(0, digits.length() - 3));
  }

  private void audit(
      UUID actor, String role, UUID sponsorId, String action, String subjectId, Object detail) {
    RlsScope.runUnscoped(
        () ->
            db.sql(
                    """
                    INSERT INTO audit_log
                      (actor_user_id, actor_role, sponsor_id, action, subject_type, subject_id, detail)
                    VALUES (:u, CAST(:r AS user_role), :s, :a, 'member', :si, CAST(:d AS jsonb))
                    """)
                .param("u", actor)
                .param("r", role)
                .param("s", sponsorId)
                .param("a", action)
                .param("si", subjectId)
                .param("d", json.writeValueAsString(detail))
                .update());
  }
}
