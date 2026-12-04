package ng.csp.api.enrolment;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.enrolment.api.EnrolmentService;
import ng.csp.api.enrolment.api.JoiningService;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Enrolling a member, from the sponsor's side.
 *
 * <p>Under {@code /v1/sponsors/{id}/...} rather than a top-level {@code /v1/enrolment}, because the
 * sponsor is not a parameter of enrolment — it is whose staff these are. The URL says so, the
 * permission is checked against it, and row-level security scopes everything underneath.
 *
 * <p>What an officer can do here is narrow, on purpose. There is no bulk enrolment and no
 * enrolment from a typed-in name: a member joins by verifying themselves (the five-step flow in
 * {@link JoiningController}) or in person at their MDA, where the officer verifies them with
 * documents and records the consent as assisted. Either way the enrolment names a consent record,
 * and the service refuses without one.
 */
@RestController
@RequestMapping("/v1")
public class EnrolmentController {

  private final EnrolmentService enrolment;
  private final JoiningService joining;

  public EnrolmentController(EnrolmentService enrolment, JoiningService joining) {
    this.enrolment = enrolment;
    this.joining = joining;
  }

  public record VerifyIdentity(
      @NotBlank @Pattern(regexp = "\\d{11}", message = "A NIN is eleven digits") String nin,
      @NotBlank @Size(min = 3) String fullName,
      @NotNull LocalDate dateOfBirth) {}

  /**
   * Check a staff record against NIMC before committing to it.
   *
   * <p>Separate from enrolling so an officer working through a pile of new starters can check one
   * without creating it — a name that does not match is a trip back to the personnel file, not a
   * member.
   *
   * <p>200 with {@code verified: false} rather than a 4xx for a mismatch: a mismatch is an answer,
   * not a malformed request, and the screen showing it needs the reason.
   */
  @PostMapping("/sponsors/{sponsorId}/enrolment/verify")
  @PreAuthorize("hasAuthority('PERM_MEMBERS_MANAGE')")
  public EnrolmentService.Identity verify(
      SessionUser session, @PathVariable UUID sponsorId, @Valid @RequestBody VerifyIdentity body) {
    session.assertSponsorScope(sponsorId);
    return enrolment.verifyIdentity(body.nin(), body.fullName(), body.dateOfBirth());
  }

  public record BeneficiaryBody(
      @NotBlank String name,
      @NotBlank String relation,
      String msisdn,
      @Min(1) @Max(100) int sharePct) {}

  public record AssistedJoining(
      String nin,
      String serviceNo,
      @NotBlank @Pattern(regexp = "basic|standard|enhanced|executive") String tier,
      List<@Valid BeneficiaryBody> beneficiaries) {}

  /**
   * Join in person at the MDA (§4.3).
   *
   * <p>The officer has verified the worker with documents — that is the whole of this endpoint's
   * trust. The consent is recorded as assisted, with the officer's identity on it, and the
   * enrolment runs on the same consent-gated path as self-service. There is no officer-only
   * enrolment that skips consent, and no list version: every worker is verified in person, one
   * at a time.
   */
  @PostMapping("/sponsors/{sponsorId}/joining/assisted")
  @PreAuthorize("hasAuthority('PERM_MEMBERS_MANAGE')")
  @ResponseStatus(HttpStatus.CREATED)
  public EnrolmentService.Enrolled assisted(
      SessionUser session, @PathVariable UUID sponsorId, @Valid @RequestBody AssistedJoining body) {
    session.assertSponsorScope(sponsorId);
    return joining.assistedEnrol(
        sponsorId, session, body.nin(), body.serviceNo(), body.tier(),
        toBeneficiaries(body.beneficiaries()));
  }

  /** The manual-review queue for one MDA: the cases waiting for an officer. */
  @GetMapping("/sponsors/{sponsorId}/joining/reviews")
  @PreAuthorize("hasAuthority('PERM_MEMBERS_MANAGE')")
  public List<JoiningService.ReviewItem> reviews(
      SessionUser session, @PathVariable UUID sponsorId) {
    session.assertSponsorScope(sponsorId);
    return joining.listReviews(sponsorId);
  }

  public record ReviewDecision(
      @NotBlank @Pattern(regexp = "cleared|rejected") String decision, String note) {}

  /**
   * Resolve one review case.
   *
   * <p>{@code cleared} means the officer verified the worker with documents and the worker can
   * now identify again and proceed; {@code rejected} turns the case away with the reason in the
   * note. The decision and the officer behind it are on the audit trail.
   */
  @PostMapping("/sponsors/{sponsorId}/joining/reviews/{profileId}/resolve")
  @PreAuthorize("hasAuthority('PERM_MEMBERS_MANAGE')")
  public JoiningService.ReviewItem resolveReview(
      SessionUser session,
      @PathVariable UUID sponsorId,
      @PathVariable UUID profileId,
      @Valid @RequestBody ReviewDecision body) {
    session.assertSponsorScope(sponsorId);
    return joining.resolveReview(sponsorId, session, profileId, body.decision(), body.note());
  }

  private static List<EnrolmentService.NewBeneficiary> toBeneficiaries(List<BeneficiaryBody> given) {
    return given == null
        ? List.of()
        : given.stream()
            .map(
                b ->
                    new EnrolmentService.NewBeneficiary(
                        b.name(), b.relation(), b.msisdn(), b.sharePct()))
            .toList();
  }
}
