package ng.csp.api.integration;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import ng.csp.api.config.CspProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * The adapters, as mocks reading the demo CSV files.
 *
 * <p>Active when {@code csp.integrations.mode} is {@code mock} — the default for the demo and for
 * local work. Every value the demo shows comes from {@code demo/fixtures/} (§12.3): the roster,
 * the deduction instruction, the remittance and the payout file. Nothing is faked on screen, and
 * nothing here is hard-coded: a mock that answers from constants is a fixture wearing an
 * adapter's clothes, and it stops being true the moment the file changes.
 *
 * <p>The existing stubs stay where they are, for the tests and for a developer who wants them
 * ({@code INTEGRATIONS_MODE=stub}). The difference is what they stand in for: a stub answers
 * from rules (any 11-digit NIN verifies), a mock answers from the demo's own files, including
 * the planted cases — the name mismatch, the member with no phone, the partial deduction and
 * the rejected line.
 *
 * <p>Two deliberate limits, stated rather than discovered:
 *
 * <ul>
 *   <li>The IPPIS adapters do <b>not</b> go through the replay log. Its {@code integration_system}
 *       enum has no IPPIS value, and adding one needs a Flyway migration — which belongs to the
 *       phase that owns migrations, not this one. A mock reading a local file makes no external
 *       call, so there is nothing to replay; the calls are logged instead. When the real IPPIS
 *       adapter lands, it registers {@code ippis} in the enum and in {@link Resilient} and routes
 *       through the log like the others.
 *   <li>The mock SMS outbox holds one-time codes in memory so the demo can show them. That is
 *       the demo working as designed (§11, §12.2) — and it is in-memory only, never persisted,
 *       never logged.
 * </ul>
 */
@Configuration
@ConditionalOnProperty(name = "csp.integrations.mode", havingValue = "mock")
public class MockIntegrations {

  private static final Logger log = LoggerFactory.getLogger(MockIntegrations.class);

  private final DemoFixtures fixtures;
  private final Path fixturesDir;

  public MockIntegrations(CspProperties props) {
    this.fixturesDir = resolveFixturesDir(props.integrations().fixturesDir());
    this.fixtures = new DemoFixtures(fixturesDir);
    log.info("Mock integrations reading demo fixtures from {}", fixturesDir);
  }

  /**
   * Where the fixture files live.
   *
   * <p>{@code csp.integrations.fixtures-dir} wins when it is set. Otherwise the checkout layout
   * decides: {@code demo/fixtures} from the repository root, {@code ../demo/fixtures} from the
   * {@code api/} directory, which is where the API runs. Anything else fails fast with the
   * places that were tried, because a demo that silently runs against no data is worse than one
   * that refuses to start.
   */
  static Path resolveFixturesDir(String configuredDir) {
    List<Path> candidates =
        configuredDir == null || configuredDir.isBlank()
            ? List.of(Path.of("demo/fixtures"), Path.of("../demo/fixtures"))
            : List.of(Path.of(configuredDir));
    for (var candidate : candidates) {
      if (Files.isDirectory(candidate)) {
        return candidate.toAbsolutePath().normalize();
      }
    }
    throw new IllegalStateException(
        "csp.integrations.mode is 'mock' but no demo fixtures directory was found. Tried: "
            + candidates
            + ". Run from the repository checkout, or set csp.integrations.fixtures-dir.");
  }

  @Bean
  MockOutbox mockOutbox() {
    return new MockOutbox();
  }

  @Bean
  IppisPayroll mockIppisPayroll() {
    return new IppisPayroll() {
      @Override
      public Optional<PayrollRecord> findByServiceNo(String serviceNo, String subject) {
        var found =
            fixtures.roster().stream().filter(r -> r.serviceNo().equals(serviceNo)).findFirst();
        log.debug("IPPIS (mock): payroll lookup by service number {} for {}", serviceNo, subject);
        return found.map(MockIntegrations::toPayrollRecord);
      }

      @Override
      public Optional<PayrollRecord> findByNinRef(String ninRef, String subject) {
        var found = fixtures.roster().stream().filter(r -> r.ninRef().equals(ninRef)).findFirst();
        log.debug("IPPIS (mock): payroll lookup by NIN reference for {}", subject);
        return found.map(MockIntegrations::toPayrollRecord);
      }
    };
  }

  @Bean
  IppisDeduction mockIppisDeduction() {
    return new IppisDeduction() {
      @Override
      public void submit(DeductionInstruction instruction, String subject) {
        // The deduction happens on the payroll run; submitting validates, it
        // does not apply. A service number IPPIS does not know is refused here,
        // so a bad batch is caught before it is sent rather than after.
        var known =
            fixtures.roster().stream().map(DemoFixtures.RosterRow::serviceNo).collect(
                Collectors.toSet());
        for (var line : instruction.lines()) {
          if (!known.contains(line.serviceNo())) {
            throw new IntegrationException.Refused(
                "ippis",
                "UNKNOWN_SERVICE_NO",
                "IPPIS holds no payroll record for service number " + line.serviceNo());
          }
          if (line.amountMinor() <= 0) {
            throw new IntegrationException.Refused(
                "ippis", "INVALID_AMOUNT", "A deduction line must be a positive amount.");
          }
        }
        log.info(
            "IPPIS (mock): deduction instruction {} for {} accepted: {} lines for {}",
            instruction.batchId(),
            instruction.mda(),
            instruction.lines().size(),
            instruction.payrollMonth());
      }

      @Override
      public Remittance readRemittance(String batchId, String subject) {
        // No file yet is the file-overdue state, not an error: an empty
        // remittance, and the ledger posts nothing until the file arrives.
        var lines =
            fixtures.remittance().stream()
                .filter(r -> r.batchId().equals(batchId))
                .map(
                    r ->
                        new RemittanceLine(
                            r.serviceNo(), r.deductedAmountMinor(), r.status(), r.reason()))
                .toList();
        if (lines.isEmpty()) {
          log.info("IPPIS (mock): no remittance file yet for batch {}", batchId);
        } else {
          log.info(
              "IPPIS (mock): remittance for batch {}: {} lines", batchId, lines.size());
        }
        return new Remittance(batchId, lines);
      }
    };
  }

  @Bean
  NinVerification mockNinVerification(ReplayLog replay) {
    return (vnin, fullName, dateOfBirth, subject) ->
        replay.around(
            ReplayLog.Call.repeatable("nimc", "verify_vnin", subject),
            // The token is what the call is about and is still not recorded.
            Redacted.of("name", fullName)
                .withheld("vnin")
                .plain("dob", String.valueOf(dateOfBirth))
                .build(),
            () -> verifyAgainstRoster(vnin, fullName, dateOfBirth));
  }

  @Bean
  Nimc mockNimc(ReplayLog replay) {
    // The legacy direct-verification interface, kept working for the old
    // enrolment path while it still exists. New code uses NinVerification,
    // which takes a consent token instead of a raw NIN. Both read the same
    // mock table; neither stores anything.
    return (nin, fullName, dateOfBirth, subject) ->
        replay.around(
            ReplayLog.Call.repeatable("nimc", "verify", subject),
            Redacted.of("name", fullName)
                .withheld("nin")
                .plain("dob", String.valueOf(dateOfBirth))
                .build(),
            () -> {
              if (nin == null || !nin.matches("\\d{11}")) {
                throw new IntegrationException.Refused(
                    "nimc", "INVALID_NIN", "That NIN is not an 11-digit number.");
              }
              var verified = verifyAgainstRoster(nin, fullName, dateOfBirth);
              return new Nimc.Verification(
                  verified.found(), verified.nameScore(), verified.dobMatches(),
                  verified.reference());
            });
  }

  @Bean
  Comms mockComms(ReplayLog replay, MockOutbox outbox) {
    return new Comms() {
      @Override
      public Accepted sendOtp(String msisdn, String code, String subject) {
        return replay.around(
            ReplayLog.Call.once("comms", "send_otp", subject, "otp:" + subject),
            Redacted.of("channel", "sms").msisdn("to", msisdn).withheld("code").build(),
            () -> {
              // No phone on record is the HR-assisted joining path, not a
              // failure to retry: there is nowhere to send the code to.
              if (msisdn == null || msisdn.isBlank()) {
                throw new IntegrationException.Refused(
                    "comms",
                    "NO_PHONE",
                    "No phone number on record for this member — join with HR assistance.");
              }
              // The code itself is never logged: it is in the mock outbox for
              // the demo screen to show, and that is the only copy. The message
              // is the designed OTP email (template 1): the code is the first
              // — and only — 6-digit number in the body, so the sign-in
              // screens' extractor ("first 6-digit number") keeps working
              // unchanged. The greeting carries no name: the code is sent
              // before any session exists, and the sender knows the number,
              // not the person behind it.
              var rendered = NotificationTemplates.otp(code);
              outbox.add(
                  msisdn, "otp", "otp", rendered.body(), null, rendered.subject(), "sms");
              log.info("SMS (mock) to {}: one-time code sent", Redacted.maskMsisdn(msisdn));
              return new Accepted("mock-" + UUID.randomUUID(), "accepted");
            });
      }

      @Override
      public Accepted notify(String msisdn, String template, Map<String, String> values,
          String subject) {
        return replay.around(
            ReplayLog.Call.once("comms", "notify", subject, "notify:%s:%s".formatted(template,
                subject)),
            Redacted.of("template", template).msisdn("to", msisdn).plain("values", values).build(),
            () -> {
              if (msisdn == null || msisdn.isBlank()) {
                throw new IntegrationException.Refused(
                    "comms", "NO_PHONE", "No phone number on record for this member.");
              }
              // The message is rendered from one of the seven templates, not
              // dumped as "template {values}": the outbox screen shows it as
              // the SMS the member would have received. Unknown templates keep
              // the old raw shape rather than failing the send — a notification
              // that did not render is worse than one that rendered plainly.
              var rendered =
                  switch (template) {
                    case "enrolled" -> NotificationTemplates.enrolled(values);
                    case "left_payroll" -> NotificationTemplates.leftPayroll(values);
                    case "benefit_case_update" -> NotificationTemplates.benefitCaseUpdate(values);
                    default -> new NotificationTemplates.Rendered(template, template + " " + values);
                  };
              outbox.add(
                  msisdn,
                  "notify",
                  template,
                  rendered.body(),
                  values.get("name"),
                  rendered.subject(),
                  "sms");
              log.info("SMS (mock) to {}: [{}] {}", Redacted.maskMsisdn(msisdn), template, values);
              return new Accepted("mock-" + UUID.randomUUID(), "accepted");
            });
      }

      @Override
      public String ussdReply(String sessionId, String msisdn, String input) {
        log.info("USSD (mock) {} from {}: {}", sessionId, Redacted.maskMsisdn(msisdn), input);
        return "CON Civil Servant Protect\n1. My benefit\n2. Last deduction\n3. Who gets paid";
      }
    };
  }

  @Bean
  Payout mockPayout(ReplayLog replay) {
    return new Payout() {
      @Override
      public String resolveAccountName(String bankCode, String accountNumber, String subject) {
        return replay.around(
            ReplayLog.Call.repeatable("payout", "resolve_name", subject),
            Redacted.of("bank", bankCode).account("account", accountNumber).build(),
            () -> {
              if (accountNumber == null || !accountNumber.matches("\\d{10}")) {
                throw new IntegrationException.Refused(
                    "payout", "INVALID_ACCOUNT", "A NUBAN account number is ten digits.");
              }
              return fixtures.payout().stream()
                  .filter(r -> r.accountRef().equals(accountNumber))
                  .map(DemoFixtures.PayoutRow::beneficiaryName)
                  .findFirst()
                  .orElse("DEMO ACCOUNT HOLDER");
            });
      }

      @Override
      public Transferred transfer(Account to, long amountMinor, String narration,
          String benefitCaseRef) {
        return replay.around(
            // The benefit case reference is the idempotency key, so a second
            // instruction for the same case is refused by the index rather
            // than by anyone remembering to check.
            ReplayLog.Call.once("payout", "transfer", benefitCaseRef,
                "transfer:" + benefitCaseRef),
            Redacted.of("bank", to.bankCode())
                .account("account", to.accountNumber())
                .plain("amountMinor", amountMinor)
                .plain("narration", narration)
                .build(),
            () -> {
              // The payout file is the demo's record of what each case's
              // benefit is: a case already marked paid there is paid, a case
              // marked pending is still waiting, and a case with no row is a
              // fresh instruction.
              var status =
                  fixtures.payout().stream()
                      .filter(r -> r.caseId().equals(benefitCaseRef))
                      .map(r -> "paid".equals(r.status()) ? "successful" : r.status())
                      .findFirst()
                      .orElse("successful");
              log.info("NIBSS (mock): {} kobo to {} for {}: {}",
                  amountMinor, Redacted.lastFour(to.accountNumber()), benefitCaseRef, status);
              return new Transferred("mock-" + UUID.randomUUID(), status, amountMinor);
            });
      }
    };
  }

  @Bean
  ReturnFiles mockReturnFiles() {
    return new ReturnFiles() {
      @Override
      public List<Remote> list(String sponsorRef) {
        // The demo's return files are the fixture files themselves: the
        // remittance is what the console polls for, the rest are there so
        // the file list is the whole demo, not one file out of context.
        return List.of("roster.csv", "deduction_instruction.csv", "remittance.csv", "payout.csv")
            .stream()
            .map(
                name -> {
                  try {
                    var path = fixturesDir.resolve(name);
                    return new Remote(
                        name, Files.size(path), Files.getLastModifiedTime(path).toInstant());
                  } catch (IOException e) {
                    throw new IntegrationException.Transient(
                        "sftp", "Could not read demo fixture file " + name, e);
                  }
                })
            .toList();
      }

      @Override
      public byte[] fetch(String sponsorRef, String path) {
        var name = Path.of(path).getFileName().toString();
        var file = fixturesDir.resolve(name);
        if (!Files.isRegularFile(file)) {
          throw new IntegrationException.Refused(
              "sftp", "NO_SUCH_FILE", "No file at " + path);
        }
        try {
          return Files.readAllBytes(file);
        } catch (IOException e) {
          throw new IntegrationException.Transient(
              "sftp", "Could not read demo fixture file " + name, e);
        }
      }
    };
  }

  /** Marker so the startup log says plainly that nothing is really being called. */
  @Bean
  Object mockIntegrationsNotice() {
    log.warn(
        "Integrations are mocked (csp.integrations.mode=mock). Values come from demo/fixtures/ — "
            + "fictional members, no SMS is sent, no NIN is verified against NIMC, and no money "
            + "moves. Set it to 'http' with the endpoints configured to change that.");
    return new Object();
  }

  private static IppisPayroll.PayrollRecord toPayrollRecord(DemoFixtures.RosterRow row) {
    return new IppisPayroll.PayrollRecord(
        row.serviceNo(),
        row.fullName(),
        row.dob(),
        row.grade(),
        row.mda(),
        row.grossPayMonthlyMinor(),
        row.phone(),
        row.ninRef());
  }

  /**
   * The mock's answer for a NIN reference: found when the roster holds it, with a fuzzy name
   * score and a date-of-birth check.
   *
   * <p>The demo's test references are the roster's {@code nin_ref} values. In the demo a vNIN
   * token stands in for the real NINAuth token: the mock matches the token against the roster,
   * and a real adapter would exchange it with NIMC instead. Either way no raw NIN is stored.
   */
  private NinVerification.Verification verifyAgainstRoster(
      String key, String fullName, LocalDate dateOfBirth) {
    var row =
        fixtures.roster().stream().filter(r -> r.ninRef().equals(key)).findFirst();
    if (row.isEmpty()) {
      return new NinVerification.Verification(false, 0, false, "mock-" + UUID.randomUUID());
    }
    return new NinVerification.Verification(
        true,
        scoreName(fullName, row.get().fullName()),
        dateOfBirth != null && dateOfBirth.equals(row.get().dob()),
        "mock-" + UUID.randomUUID());
  }

  /**
   * How alike two names are, 0–100.
   *
   * <p>Exact after normalising case, punctuation and spacing: 100. Differing only by a known
   * spelling variant (Mohammed/Muhammad, Abdullahi/Abdulai): 72 — the same person, most likely,
   * but not certain enough to pass without a human looking, which is exactly the planted
   * mismatch case. Anything else scores on shared name parts, so a missing middle name costs
   * less than a different surname.
   */
  static int scoreName(String supplied, String recorded) {
    if (supplied == null || supplied.isBlank() || recorded == null || recorded.isBlank()) {
      return 0;
    }
    var a = normalise(supplied);
    var b = normalise(recorded);
    if (a.equals(b)) {
      return 100;
    }
    var aTokens = Set.copyOf(List.of(a.split(" ")));
    var bTokens = Set.copyOf(List.of(b.split(" ")));
    if (canonical(aTokens).equals(canonical(bTokens))) {
      return 72;
    }
    var shared = aTokens.stream().filter(bTokens::contains).count();
    var most = Math.max(aTokens.size(), bTokens.size());
    return most == 0 ? 0 : (int) Math.round(100.0 * shared / most);
  }

  private static String normalise(String name) {
    return name.toLowerCase().replaceAll("[^a-z ]", " ").replaceAll("\\s+", " ").trim();
  }

  private static Set<String> canonical(Set<String> tokens) {
    return tokens.stream().map(MockIntegrations::canonicalToken).collect(Collectors.toSet());
  }

  private static String canonicalToken(String token) {
    return switch (token) {
      case "mohammed", "muhammad", "mohamed", "mohammad" -> "mohammed";
      case "abdullahi", "abdulai", "abdallah", "abdullai" -> "abdullahi";
      case "yusuf", "yusuph" -> "yusuf";
      case "ibrahim", "ibraheem" -> "ibrahim";
      default -> token;
    };
  }
}
