package ng.csp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;
import ng.csp.api.config.RlsScope;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

/**
 * End-to-end verification of the embedded Spring Authorization Server: OIDC discovery, form login,
 * Authorization Code + PKCE exchange, and resource-server acceptance on {@code /v1/auth/session}.
 */
@SpringBootTest
@ActiveProfiles("test")
class AuthServerTest {

  @Autowired WebApplicationContext wac;
  @Autowired JdbcClient db;

  private MockMvc mvc;

  @BeforeEach
  void setUp() {
    mvc = MockMvcBuilders.webAppContextSetup(wac).apply(springSecurity()).build();
    RlsScope.set(RlsScope.system());
    for (var table :
        List.of(
            "integration_calls",
            "benefit_case_documents",
            "benefit_case_stages",
            "benefit_cases",
            "beneficiary_events",
            "beneficiaries",
            "contributions",
            "collection_cycles",
            "users",
            "members",
            "sponsors")) {
      db.sql("TRUNCATE TABLE " + table + " CASCADE").update();
    }
    var sponsorId =
        db.sql(
                """
                INSERT INTO sponsors (type, name, short_name, tag, method, rail_code, rail_label, collection_day)
                VALUES ('federal', 'Fed. Min. of Education', 'IPPIS', 'FEDERAL', 'payroll', 'CSP-114', 'IPPIS CSP-114', 28)
                RETURNING id
                """)
            .query(UUID.class)
            .single();
    db.sql(
            """
            INSERT INTO users (oidc_subject, full_name, email, role, sponsor_id)
            VALUES ('11111111-0000-4000-8000-000000000001', 'Amina Bello', 'amina@education.gov.ng', 'sponsor_preparer', :s)
            """)
        .param("s", sponsorId)
        .update();
  }

  @AfterEach
  void resetScope() {
    RlsScope.clear();
  }

  @Test
  @DisplayName("OIDC discovery and PKCE sign-in produce a token accepted by the resource server")
  void pkceSignInWorksEndToEnd() throws Exception {
    var discovery =
        mvc.perform(get("/.well-known/openid-configuration").header("Origin", "http://localhost:5173"))
            .andExpect(status().isOk())
            .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:5173"))
            .andReturn()
            .getResponse()
            .getContentAsString();
    assertThat(discovery).contains("/oauth2/authorize").contains("/oauth2/token");

    var loginHtml =
        mvc.perform(get("/login"))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString();
    assertThat(loginHtml).contains("Sponsor console sign in").contains("name=\"_csrf\"");

    var session = new MockHttpSession();
    var loginResult =
        mvc.perform(
                post("/login")
                    .session(session)
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                    .param("username", "amina")
                    .param("password", "test-password"))
            .andExpect(status().isFound())
            .andReturn();
    assertThat(loginResult.getResponse().getRedirectedUrl()).doesNotContain("error");

    var verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk-test-verifier-12345";
    var challenge =
        Base64.getUrlEncoder()
            .withoutPadding()
            .encodeToString(
                MessageDigest.getInstance("SHA-256")
                    .digest(verifier.getBytes(StandardCharsets.US_ASCII)));
    var redirectUri = "http://localhost:5173/console/signed-in";

    var authorizeResult =
        mvc.perform(
                get("/oauth2/authorize")
                    .session(session)
                    .queryParam("response_type", "code")
                    .queryParam("client_id", "csp-console")
                    .queryParam("redirect_uri", redirectUri)
                    .queryParam("scope", "openid profile email")
                    .queryParam("state", "state123")
                    .queryParam("code_challenge", challenge)
                    .queryParam("code_challenge_method", "S256"))
            .andReturn();
    var authorizeResp = authorizeResult.getResponse();
    assertThat(authorizeResp.getStatus())
        .withFailMessage("status=%s err=%s body=%s", authorizeResp.getStatus(), authorizeResp.getErrorMessage(), authorizeResp.getContentAsString())
        .isEqualTo(302);
    var location = authorizeResult.getResponse().getHeader("Location");
    assertThat(location).startsWith(redirectUri + "?");
    var codeMatcher = Pattern.compile("[?&]code=([^&]+)").matcher(location);
    assertThat(codeMatcher.find()).isTrue();
    var code = codeMatcher.group(1);

    var tokenBody =
        mvc.perform(
                post("/oauth2/token")
                    .header("Origin", "http://localhost:5173")
                    .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                    .param("grant_type", "authorization_code")
                    .param("client_id", "csp-console")
                    .param("redirect_uri", redirectUri)
                    .param("code", code)
                    .param("code_verifier", verifier))
            .andExpect(status().isOk())
            .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:5173"))
            .andReturn()
            .getResponse()
            .getContentAsString();

    var tokenMatcher = Pattern.compile("\"access_token\"\\s*:\\s*\"([^\"]+)\"").matcher(tokenBody);
    assertThat(tokenMatcher.find()).isTrue();
    var accessToken = tokenMatcher.group(1);

    var sessionBody =
        mvc.perform(
                get("/v1/auth/session")
                    .header("Authorization", "Bearer " + accessToken))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString();
    assertThat(sessionBody)
        .contains("\"role\":\"sponsor_preparer\"")
        .contains("\"name\":\"Amina Bello\"");
  }
}
