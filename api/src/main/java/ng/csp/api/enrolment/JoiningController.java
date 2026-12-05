package ng.csp.api.enrolment;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.enrolment.api.EnrolmentService;
import ng.csp.api.enrolment.api.JoiningService;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Joining the scheme (final design §4.2).
 *
 * <p>Five steps, all under {@code /v1/joining}: identify, resolve (in the same
 * call — the matched record comes back with the joining id), verify by
 * one-time code, confirm and consent, enrol. The first three steps are public
 * — a worker who has not joined yet has no session, by definition — and the
 * joining id is the bearer until the code is verified. From the consent step
 * on, the short-lived verification session binds the caller to the resolved
 * member, and the service refuses a token for anybody else.
 *
 * <p>There is deliberately no way to enrol here without the consent step
 * having run: the enrol call names the consent record, and the service
 * checks it.
 */
@RestController
@RequestMapping("/v1/joining")
public class JoiningController {

  private final JoiningService joining;

  public JoiningController(JoiningService joining) {
    this.joining = joining;
  }

  public record IdentifyRequest(String nin, String serviceNo) {}

  /**
   * Steps 1 and 2: identify and resolve.
   *
   * <p>Either a NIN or a service number. The matched record comes back —
   * name, MDA, grade, the phone on record masked — for the worker to confirm,
   * or the case goes to the manual-review queue with a reason and the worker
   * is told what is happening instead of being failed on the spot.
   */
  @PostMapping("/identify")
  public JoiningService.Resolved identify(@Valid @RequestBody IdentifyRequest body) {
    if (body.nin() != null && !body.nin().isBlank()) {
      return joining.identify(body.nin());
    }
    if (body.serviceNo() != null && !body.serviceNo().isBlank()) {
      return joining.identify(body.serviceNo());
    }
    throw ng.csp.api.web.ApiException.badRequest("Give a NIN or a service number.");
  }

  @PostMapping("/{joiningId}/code")
  public JoiningService.Challenge sendCode(@PathVariable UUID joiningId) {
    return joining.sendCode(joiningId);
  }

  public record VerifyRequest(
      @NotNull UUID challengeId,
      @NotBlank @Pattern(regexp = "^\\d{6}$", message = "The code is six digits") String code) {}

  /** Step 3: the code, exchanged for a short-lived verification session. */
  @PostMapping("/{joiningId}/verify")
  public JoiningService.Verified verify(
      @PathVariable UUID joiningId, @Valid @RequestBody VerifyRequest body) {
    return joining.verifyCode(joiningId, body.challengeId(), body.code());
  }

  /**
   * Where this joining stands, for resuming it.
   *
   * <p>Public, like the identify and code steps: a worker resuming has no session yet, and the
   * joining id is the bearer. A pure read — it creates no session and mints no token.
   */
  @GetMapping("/{joiningId}")
  public JoiningService.JoiningStatus status(@PathVariable UUID joiningId) {
    return joining.status(joiningId);
  }

  /** Step 4, read: what the consent screen shows. */
  @GetMapping("/{joiningId}/consent-preview")
  public JoiningService.ConsentPreview consentPreview(
      SessionUser session, @PathVariable UUID joiningId) {
    return joining.consentPreview(joiningId, session);
  }

  /** Step 4, read-back: the consent record this joining made, with the tier it authorised. */
  @GetMapping("/{joiningId}/consent")
  public JoiningService.ConsentReadBack readConsent(
      SessionUser session, @PathVariable UUID joiningId) {
    return joining.consentRecord(joiningId, session);
  }

  public record ConsentRequest(
      @NotBlank @Pattern(regexp = "basic|standard|enhanced|executive") String tierId) {}

  /** Step 4, write: the NDPA consent record. */
  @PostMapping("/{joiningId}/consent")
  @ResponseStatus(HttpStatus.CREATED)
  public JoiningService.Consented consent(
      SessionUser session, @PathVariable UUID joiningId, @Valid @RequestBody ConsentRequest body) {
    return joining.consent(joiningId, session, body.tierId());
  }

  public record BeneficiaryBody(
      @NotBlank String name,
      @NotBlank String relation,
      String msisdn,
      @Min(1) @Max(100) int sharePct) {}

  public record EnrolRequest(
      @NotBlank @Pattern(regexp = "basic|standard|enhanced|executive") String tierId,
      @NotNull UUID consentRecordId,
      @Size(max = 8) List<@Valid BeneficiaryBody> beneficiaries) {}

  /** Step 5: enrol, on the back of the consent record just made. */
  @PostMapping("/{joiningId}/enrol")
  @ResponseStatus(HttpStatus.CREATED)
  public EnrolmentService.Enrolled enrol(
      SessionUser session, @PathVariable UUID joiningId, @Valid @RequestBody EnrolRequest body) {
    return joining.enrol(
        joiningId,
        session,
        body.tierId(),
        body.consentRecordId(),
        toBeneficiaries(body.beneficiaries()));
  }

  /** Decline the invitation. Recorded, not chased. */
  @PostMapping("/{joiningId}/decline")
  public java.util.Map<String, String> decline(
      SessionUser session, @PathVariable UUID joiningId) {
    return java.util.Map.of("status", joining.decline(joiningId, session));
  }

  private static List<EnrolmentService.NewBeneficiary> toBeneficiaries(
      List<BeneficiaryBody> given) {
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
