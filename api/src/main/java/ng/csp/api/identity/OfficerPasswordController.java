package ng.csp.api.identity;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.UUID;
import ng.csp.api.identity.api.OfficerPasswordService;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Officer passwords: forgot-password by reset code, signed-in change, admin reset.
 *
 * <p>Console officers only — members have no passwords and there is no member door here.
 * The two public endpoints answer identically for unknown usernames, so neither can be used
 * to ask whether a name is a console account.
 */
@RestController
@RequestMapping("/v1/auth/officer/password")
public class OfficerPasswordController {

  private final OfficerPasswordService passwords;

  public OfficerPasswordController(OfficerPasswordService passwords) {
    this.passwords = passwords;
  }

  public record ForgotRequest(@NotBlank @Size(min = 1, max = 64) String username) {}

  public record ForgotResponse(UUID challengeId, long expiresIn) {}

  public record ResetRequest(
      @NotNull UUID challengeId,
      @NotBlank @Pattern(regexp = "^\\d{6}$", message = "The code is six digits") String code,
      @NotBlank @Size(min = 8, max = 128) String newPassword) {}

  public record ChangeRequest(
      @NotBlank String currentPassword, @NotBlank @Size(min = 8, max = 128) String newPassword) {}

  public record AdminResetRequest(
      @NotNull UUID userId, @NotBlank @Size(min = 8, max = 128) String newPassword) {}

  public record ChangedResponse(boolean changed) {}

  /**
   * Send a reset code to the officer's scheme email.
   *
   * <p>Public, because an officer who forgot their password has no session. The code is
   * delivered through the demo outbox, like the member OTP — there is no real email in the
   * demo — and the response never carries the code.
   */
  @PostMapping("/forgot")
  public ForgotResponse forgot(@Valid @RequestBody ForgotRequest body) {
    var issued = passwords.requestReset(body.username());
    return new ForgotResponse(issued.challengeId(), issued.expiresIn());
  }

  /** Exchange a reset code for a new password. Public, for the same reason. */
  @PostMapping("/reset")
  public ChangedResponse reset(@Valid @RequestBody ResetRequest body) {
    passwords.resetWithCode(body.challengeId(), body.code(), body.newPassword());
    return new ChangedResponse(true);
  }

  /** The signed-in officer's own password. Any console role: all six hold passwords. */
  @PostMapping("/change")
  public ChangedResponse change(SessionUser session, @Valid @RequestBody ChangeRequest body) {
    passwords.changePassword(session, body.currentPassword(), body.newPassword());
    return new ChangedResponse(true);
  }

  /**
   * Reset another officer's password, for the scheme administrator only.
   *
   * <p>The annotation admits the two ROLES_MANAGE holders (Ibrahim and Ops); the service
   * narrows it to the sponsor admin alone, because Ops running the scheme must not also
   * be able to set any officer's password.
   */
  @PostMapping("/admin-reset")
  @PreAuthorize("hasAuthority('PERM_ROLES_MANAGE')")
  public ChangedResponse adminReset(
      SessionUser session, @Valid @RequestBody AdminResetRequest body) {
    passwords.adminResetPassword(session, body.userId(), body.newPassword());
    return new ChangedResponse(true);
  }
}
