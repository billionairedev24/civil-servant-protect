package ng.csp.api.benefit;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ng.csp.api.benefit.api.BenefitCaseService;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.evidence.Evidence;
import org.springframework.core.io.InputStreamResource;
import org.springframework.core.io.Resource;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/v1")
public class BenefitCaseController {

  private final BenefitCaseService cases;

  public BenefitCaseController(BenefitCaseService cases) {
    this.cases = cases;
  }

  public record OpenCase(
      @NotBlank @Size(min = 2) String reporterRelation,
      UUID beneficiaryId,
      Map<String, Object> answers,
      /**
       * Which benefit is being requested: {@code "death" |
       * "accidental_death" | "accident" | "sickness" | "disability" |
       * "temporary_disability" | "funeral_advance" | "education_support"}.
       * Absent means the death benefit, as before — the documents the case
       * asks for follow the kind.
       */
      String kind) {}

  @PostMapping("/benefit-cases")
  @PreAuthorize("hasAuthority('PERM_BENEFIT_CASE_CREATE')")
  @ResponseStatus(HttpStatus.CREATED)
  public BenefitCaseService.Opened open(SessionUser session, @Valid @RequestBody OpenCase body) {
    return cases.open(
        session, body.reporterRelation(), body.beneficiaryId(),
        body.answers() == null ? Map.of() : body.answers(), body.kind());
  }

  @GetMapping("/benefit-cases/{ref}")
  @PreAuthorize("hasAuthority('PERM_BENEFIT_CASE_READ_OWN') or hasAuthority('PERM_BENEFIT_CASE_READ_ANY')")
  public BenefitCaseService.CaseDetail byRef(SessionUser session, @PathVariable String ref) {
    return cases.byRef(session, ref);
  }

  public record BeginUpload(
      @NotBlank String docKey,
      @NotBlank String filename,
      @NotBlank @Pattern(
              regexp = "application/pdf|image/jpeg|image/png",
              message = "Send a PDF, a JPEG or a PNG.")
          String contentType,
      @Positive @Max(value = 10 * 1024 * 1024, message = "Documents are capped at 10 MB")
          int byteSize) {}

  /**
   * Ask where to put a file.
   *
   * <p>The answer is a URL the client uploads to directly — a presigned PUT at the bucket, or this
   * service's own endpoint in development. Either way the client follows what it is given and does
   * not know which storage is behind it.
   */
  @PostMapping("/benefit-cases/{ref}/documents/upload")
  @PreAuthorize("hasAuthority('PERM_BENEFIT_CASE_CREATE')")
  public Evidence.Upload beginUpload(
      SessionUser session, @PathVariable String ref, @Valid @RequestBody BeginUpload body) {
    return cases.beginUpload(
        session, ref, body.docKey(), body.filename(), body.contentType(), body.byteSize());
  }

  public record AttachDocument(@NotBlank String docKey) {}

  /** Confirm the upload landed. The server checks the store rather than taking the client's word. */
  @PostMapping("/benefit-cases/{ref}/documents")
  @PreAuthorize("hasAuthority('PERM_BENEFIT_CASE_CREATE')")
  public BenefitCaseService.DocumentResult attach(
      SessionUser session, @PathVariable String ref, @Valid @RequestBody AttachDocument body) {
    return cases.attachDocument(session, ref, body.docKey());
  }

  /**
   * Read a document back — the benefit officer's copy of the certificate.
   *
   * <p>Streamed through this service rather than handed out as a presigned GET, because a presigned
   * URL to a death certificate is a link that works for anyone who ends up with it, and these are
   * exactly the documents whose reads should appear in an audit trail.
   */
  @GetMapping("/benefit-cases/{ref}/documents/{docKey}/file")
  @PreAuthorize("hasAuthority('PERM_BENEFIT_CASE_READ_OWN') or hasAuthority('PERM_BENEFIT_CASE_READ_ANY')")
  public ResponseEntity<Resource> document(
      SessionUser session, @PathVariable String ref, @PathVariable String docKey) {
    var doc = cases.document(session, ref, docKey);
    return ResponseEntity.ok()
        .contentType(MediaType.parseMediaType(doc.contentType()))
        // Inline: a benefit officer wants to look at it, not collect a downloads folder.
        .header(
            HttpHeaders.CONTENT_DISPOSITION,
            ContentDisposition.inline().filename(doc.filename()).build().toString())
        .body(new InputStreamResource(doc.body()));
  }

  /**
   * Who this benefit case is about.
   *
   * <p>For a relative who has just verified and has to be sure they have the right person before
   * they report a death. The name and the CSP-ID and nothing else — not the benefit, not the
   * contribution, not the grade, all of which `/v1/members/me/summary` would have handed over.
   */
  @GetMapping("/benefit-cases/subject")
  @PreAuthorize("hasAuthority('PERM_BENEFIT_CASE_CREATE')")
  public BenefitCaseService.Subject subject(SessionUser session) {
    return cases.subject(session);
  }

  /** The member's own benefit cases. Scoped to the session — there is no id to pass. */
  @GetMapping("/members/me/benefit-cases")
  @PreAuthorize("hasAuthority('PERM_BENEFIT_CASE_READ_OWN')")
  public Map<String, List<BenefitCaseService.MyCase>> mine(SessionUser session) {
    return Map.of("cases", cases.mine(session));
  }

  @GetMapping("/benefit-cases")
  @PreAuthorize("hasAuthority('PERM_BENEFIT_CASE_READ_ANY')")
  public Map<String, List<BenefitCaseService.QueueItem>> queue() {
    return Map.of("cases", cases.queue());
  }

  public record Pay(
      @NotBlank @Pattern(regexp = "\\d{3}", message = "A bank code is three digits") String bankCode,
      @NotBlank @Pattern(regexp = "\\d{10}", message = "A NUBAN account number is ten digits")
          String accountNumber) {}

  /**
   * Send an approved benefit case's money.
   *
   * <p>A different permission from deciding, held by a different role. The benefit officer
   * decides; operations pays. See BenefitCaseService#pay and the payer_is_not_decider constraint.
   */
  @PostMapping("/benefit-cases/{ref}/pay")
  @PreAuthorize("hasAuthority('PERM_BENEFIT_CASE_PAY')")
  public BenefitCaseService.Paid pay(
      SessionUser session, @PathVariable String ref, @Valid @RequestBody Pay body) {
    return cases.pay(session, ref, body.bankCode(), body.accountNumber());
  }

  public record Decide(
      @NotBlank @Pattern(regexp = "approve|decline|request_more") String decision,
      @NotBlank @Size(min = 4, message = "Say why — this is kept on the case trail.") String note,
      Long amountMinor) {}

  /**
   * Decide a benefit case.
   *
   * <p>{@code amountMinor} is optional and, if given, must match the amount the scheme rules give
   * for this kind and tier — the officer confirms the amount, never sets it. For a death case
   * that is the full family benefit: a funeral advance already paid to the family is additional
   * to it, never deducted from it.
   */
  @PostMapping("/benefit-cases/{ref}/decide")
  @PreAuthorize("hasAuthority('PERM_BENEFIT_CASE_DECIDE')")
  public Map<String, String> decide(
      SessionUser session, @PathVariable String ref, @Valid @RequestBody Decide body) {
    var status = cases.decide(session, ref, body.decision(), body.note(), body.amountMinor());
    return Map.of("ref", ref, "status", status);
  }
}
