package ng.csp.api.member.api;

/**
 * The protection card's offline token.
 *
 * <p>A hospital gate somewhere with no signal has to tell a real card from a screenshot of one. So
 * the QR carries a payload signed by us and valid for 90 days: the gate verifies the signature
 * against a key it already holds and never calls the network.
 *
 * <p>HMAC keeps the demo self-contained. A deployment that hands the key to hospitals needs an
 * asymmetric signature instead — they must be able to verify without holding anything that lets them
 * mint a card. That swap is this class.
 */
public interface CardService extends MemberService.CardSigner {

  /** What a gate-side verifier does. Public so a test can prove it round-trips. */
  boolean verify(String token);
}
