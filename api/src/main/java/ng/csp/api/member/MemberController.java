package ng.csp.api.member;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.benefit.api.BenefitAmountsService;
import ng.csp.api.domain.Pricing;
import ng.csp.api.member.api.CardService;
import ng.csp.api.member.api.MemberService;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/v1")
public class MemberController {

  private final MemberService members;
  private final CardService cards;
  private final CardQr qr;
  private final BenefitAmountsService amounts;

  public MemberController(
      MemberService members, CardService cards, CardQr qr, BenefitAmountsService amounts) {
    this.members = members;
    this.cards = cards;
    this.qr = qr;
    this.amounts = amounts;
  }

  @GetMapping("/members/me/summary")
  @PreAuthorize("hasAuthority('PERM_MEMBER_READ')")
  public MemberService.Summary summary(SessionUser session) {
    return members.summary(session.requireMemberId(), Instant.now());
  }

  @GetMapping("/members/me/card")
  @PreAuthorize("hasAuthority('PERM_MEMBER_READ')")
  public MemberService.Card card(SessionUser session) {
    return members.card(session.requireMemberId(), cards, qr);
  }

  @GetMapping("/members/me/mandate")
  @PreAuthorize("hasAuthority('PERM_MEMBER_READ')")
  public MemberService.MandateView mandate(SessionUser session) {
    return members.mandate(session.requireMemberId());
  }

  @GetMapping("/members/me/contributions")
  @PreAuthorize("hasAuthority('PERM_MEMBER_READ')")
  public MemberService.Ledger contributions(
      SessionUser session,
      @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
      @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
      @RequestParam(required = false) String status,
      @RequestParam(defaultValue = "24") @Min(1) @Max(100) int limit) {
    return members.contributions(session.requireMemberId(), from, to, status, limit);
  }

  @GetMapping("/members/me/beneficiaries")
  @PreAuthorize("hasAuthority('PERM_MEMBER_READ')")
  public MemberService.BeneficiarySet beneficiaries(SessionUser session) {
    return members.beneficiaries(session.requireMemberId());
  }

  public record PersonBody(
      @NotBlank @Size(min = 2) String name,
      @NotBlank @Size(min = 2) String relation,
      String msisdn,
      String nin,
      @Min(1) @Max(100) int sharePct) {}

  public record ReplaceBeneficiaries(
      @NotNull
          @Size(
              min = 2,
              max = 8,
              message = "Name at least two people, so one unreachable name never stalls a claim.")
          List<@Valid PersonBody> people) {}

  @PutMapping("/members/me/beneficiaries")
  @PreAuthorize("hasAuthority('PERM_MEMBER_WRITE_BENEFICIARIES')")
  public Map<String, Object> replaceBeneficiaries(
      SessionUser session, @Valid @RequestBody ReplaceBeneficiaries body) {
    members.replaceBeneficiaries(
        session,
        body.people().stream()
            .map(p -> new MemberService.PersonInput(p.name(), p.relation(), p.msisdn(), p.nin(), p.sharePct()))
            .toList());
    return Map.of("ok", true, "people", body.people().size());
  }

  /** The annual "are these still the people you want paid?" tap. */
  @PostMapping("/members/me/beneficiaries/confirm")
  @PreAuthorize("hasAuthority('PERM_MEMBER_WRITE_BENEFICIARIES')")
  public Map<String, Instant> confirm(SessionUser session) {
    return Map.of("confirmedAt", members.confirmBeneficiaries(session));
  }

  @GetMapping("/members/me/dependants")
  @PreAuthorize("hasAuthority('PERM_MEMBER_READ')")
  public Map<String, List<MemberService.Dependant>> dependants(SessionUser session) {
    return Map.of("dependants", members.dependants(session.requireMemberId()));
  }

  public record AddDependant(
      @NotBlank @Size(min = 2) String name,
      @NotBlank @Size(min = 2) String relation,
      @NotNull @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate dob) {}

  @PostMapping("/members/me/dependants")
  @PreAuthorize("hasAuthority('PERM_MEMBER_WRITE_DEPENDANTS')")
  @ResponseStatus(HttpStatus.CREATED)
  public MemberService.AddedDependant addDependant(
      SessionUser session, @Valid @RequestBody AddDependant body) {
    return members.addDependant(session.requireMemberId(), body.name(), body.relation(), body.dob());
  }

  /**
   * Take somebody off the member's record.
   *
   * <p>Their row stays — it is what says they were on the record from March to September.
   */
  @DeleteMapping("/members/me/dependants/{dependantId}")
  @PreAuthorize("hasAuthority('PERM_MEMBER_WRITE_DEPENDANTS')")
  public MemberService.RemovedDependant removeDependant(
      SessionUser session, @PathVariable UUID dependantId) {
    return members.removeDependant(session.requireMemberId(), dependantId);
  }

  /**
   * The benefit schedule. Keyed, not positional, so a locale can reorder it.
   *
   * <p>The tiers and contributions are the static schedule; the family
   * benefit on each tier is the served configuration, so an amount the
   * scheme admin changed is the amount an enrolment screen shows — the
   * alternative is the app and the API disagreeing about what a family is
   * owed, which is the failure this endpoint exists to prevent.
   */
  @GetMapping("/products/schedule")
  public Pricing.Schedule schedule() {
    var current = Pricing.SCHEDULE;
    return new Pricing.Schedule(
        current.wordingVersion(),
        current.effectiveFrom(),
        current.tiers().stream()
            .map(
                tier ->
                    new Pricing.Tier(
                        tier.code(),
                        tier.name(),
                        tier.contributionMinor(),
                        tier.benefits().stream()
                            .map(
                                benefit ->
                                    "family_benefit".equals(benefit.key())
                                        ? Pricing.Benefit.of(
                                            benefit.key(),
                                            amounts.amountMinorFor("death", tier.code()) / 100)
                                        : benefit)
                            .toList()))
            .toList());
  }
}
