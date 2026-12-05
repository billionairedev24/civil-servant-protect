package ng.csp.api.config;

import ng.csp.api.crypto.KeyVault;
import ng.csp.api.crypto.Pkcs11KeyVault;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/**
 * A development convenience that would be a credential leak in production.
 *
 * <p>Refusing to start is deliberate. A warning in a log nobody reads is how {@code otp.echo} ends
 * up live, and an endpoint that hands out sign-in codes gives away every account to anyone who knows
 * a phone number.
 */
@Component
@Profile("prod")
public class ProductionSafetyCheck implements InitializingBean {

  private final CspProperties props;
  private final KeyVault keys;
  private final String rollFileKey;
  private final boolean embeddedAuthServer;

  public ProductionSafetyCheck(
      CspProperties props,
      KeyVault keys,
      @org.springframework.beans.factory.annotation.Value("${csp.roll-file.signing-key:}")
          String rollFileKey,
      @org.springframework.beans.factory.annotation.Value("${csp.auth-server.enabled:true}")
          boolean embeddedAuthServer) {
    this.props = props;
    this.keys = keys;
    this.rollFileKey = rollFileKey;
    this.embeddedAuthServer = embeddedAuthServer;
  }

  @Override
  public void afterPropertiesSet() {
    if (embeddedAuthServer) {
      throw new IllegalStateException(
          """
          Refusing to start: csp.auth-server.enabled is true under the prod profile.
          The embedded authorization server is a demo component: its signing key is generated at \
          startup and its accounts live in this process's environment. Detach it into a backed \
          OIDC service, set CSP_AUTH_SERVER_ENABLED=false on this API, and point \
          CSP_OIDC_ISSUER_URI at the external issuer.""");
    }
    if (props.jwtSecret() == null || props.jwtSecret().isBlank()) {
      throw new IllegalStateException(
          """
          Refusing to start: csp.jwt-secret is unset under the prod profile.
          Member tokens would be signed with no key at all. Put a secret of at least 32 \
          characters in Vault and set JWT_SECRET.""");
    }

    if (props.otp().isRelaxed()) {
      throw new IllegalStateException(
          """
          Refusing to start: csp.otp.echo / csp.otp.fixed-code are set under the prod profile.
          They return or pin the sign-in code, which hands every account to anyone who knows a \
          phone number. Unset both, or do not run with --spring.profiles.active=prod.""");
    }

    if (props.otp().usesMemory()) {
      throw new IllegalStateException(
          """
          Refusing to start: csp.otp.store is 'memory' under the prod profile.
          In-memory OTP challenges do not share across replicas and are lost on restart. \
          Set CSP_OTP_STORE=redis with Redis configured.""");
    }

    if (props.integrations().isStubbed()) {
      throw new IllegalStateException(
          """
          Refusing to start: csp.integrations.mode is 'stub' or 'mock' under the prod profile.
          Stubbed and mocked adapters answer locally — no SMS is sent, no NIN is checked against NIMC and no \
          payout reaches NIBSS — while every screen reports success. A scheme that silently stops \
          telling its members anything is worse than one that is plainly down. Set \
          INTEGRATIONS_MODE=http and configure the endpoints.""");
    }

    if (props.evidence().isLocal()) {
      throw new IllegalStateException(
          """
          Refusing to start: csp.evidence.mode is 'local' under the prod profile.
          Benefit-case evidence would be written to a directory on one pod — no encryption at rest, no \
          object lock, no retention, and gone when the pod is replaced. A death certificate is the \
          document a payout is justified by, and losing it means asking a bereaved family for it \
          again. Set EVIDENCE_MODE=s3 with the bucket and credentials.""");
    }

    if (rollFileKey == null || rollFileKey.isBlank()) {
      throw new IllegalStateException(
          """
          Refusing to start: csp.roll-file.signing-key is unset under the prod profile.
          Roll files would be signed with a key generated at startup and lost when this pod is \
          replaced, so every signature stops verifying at the next restart — which is worse than \
          not signing at all, because the file still looks signed. Put a PGP secret key in Vault \
          and set csp.roll-file.signing-key and csp.roll-file.passphrase.""");
    }

    if (!(keys instanceof Pkcs11KeyVault)) {
      throw new IllegalStateException(
          """
          Refusing to start: the NIN keys are derived from csp.jwt-secret under the prod profile.
          The build spec puts L3 key material in an in-country HSM, and a derived key lives in the \
          same environment variable as the token secret — one leak is both. Set \
          csp.crypto.hsm.enabled=true with the PKCS#11 config and PIN.

          Member tokens move from HS256 to ES256 with that switch, because the algorithm is the \
          vault's and only ES256 can be signed by a key that stays in the device. Set \
          csp.crypto.previous-hmac-secret for one deploy so tokens already in people's hands keep \
          working, then unset it.""");
    }
  }
}
