package ng.csp.api.authserver;

import java.util.List;
import java.util.Optional;

/**
 * Seeded console accounts for the embedded authorization server.
 *
 * <p>Each {@code subject} matches the pinned {@code oidc_subject} created by {@code DemoSeed} so
 * signing in resolves directly to the seeded staff user and sponsor scope.
 */
public final class ConsoleUsers {

  public record ConsoleUser(
      String subject,
      String username,
      String password,
      String fullName,
      String email,
      String role,
      String sponsorRef) {}

  private static final List<ConsoleUser> USERS =
      List.of(
          new ConsoleUser(
              "11111111-0000-4000-8000-000000000001",
              "amina",
              "password",
              "Amina Bello",
              "amina@education.gov.ng",
              "sponsor_preparer",
              "CSP-114"),
          new ConsoleUser(
              "11111111-0000-4000-8000-000000000002",
              "musa",
              "password",
              "Musa Danjuma",
              "musa@education.gov.ng",
              "sponsor_approver",
              "CSP-114"),
          new ConsoleUser(
              "11111111-0000-4000-8000-000000000003",
              "ngozi",
              "password",
              "Ngozi Eze",
              "ngozi@education.gov.ng",
              "sponsor_viewer",
              "CSP-114"),
          new ConsoleUser(
              "11111111-0000-4000-8000-000000000004",
              "ibrahim",
              "password",
              "Ibrahim Sule",
              "ibrahim@education.gov.ng",
              "sponsor_admin",
              "CSP-114"),
          new ConsoleUser(
              "11111111-0000-4000-8000-000000000005",
              "assessor",
              "password",
              "A. Bello",
              "assessor@education.gov.ng",
              "assessor",
              null),
          new ConsoleUser(
              "11111111-0000-4000-8000-000000000006",
              "ops",
              "password",
              "CSP Operations",
              "ops@csp.ng",
              "csp_admin",
              null));

  private ConsoleUsers() {}

  public static List<ConsoleUser> all() {
    return USERS;
  }

  public static Optional<ConsoleUser> findByUsername(String username) {
    if (username == null) {
      return Optional.empty();
    }
    return USERS.stream().filter(u -> u.username().equals(username)).findFirst();
  }
}
