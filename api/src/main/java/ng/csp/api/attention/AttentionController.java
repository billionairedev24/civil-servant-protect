package ng.csp.api.attention;

import ng.csp.api.attention.api.AttentionService;
import ng.csp.api.identity.SessionUser;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The console's attention read: what needs this officer, across the whole
 * scheme (workflow proposal, changes 1–2).
 *
 * <p>One endpoint for every console role. The service decides what the
 * caller's permissions entitle them to see, so the gate here only needs to
 * keep members out: a console officer holds {@code SPONSOR_READ}, the
 * benefit officer holds {@code BENEFIT_CASE_READ_ANY}, and nobody else needs
 * this read at all.
 */
@RestController
@RequestMapping("/v1")
public class AttentionController {

  private final AttentionService attention;

  public AttentionController(AttentionService attention) {
    this.attention = attention;
  }

  @GetMapping("/attention")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ') or hasAuthority('PERM_BENEFIT_CASE_READ_ANY')")
  public AttentionService.Attention attention(SessionUser session) {
    return attention.attention(session);
  }
}
