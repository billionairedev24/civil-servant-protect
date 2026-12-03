# Single-container demo bundle: React SPA + Spring Boot API + Spring Authorization Server.
# Requires only PostgreSQL (OTP challenges stay in-memory when CSP_OTP_STORE=memory).

# ── 1. Build frontend SPA in same-origin mode ───────────────────────────────
FROM node:22-alpine AS web-build

WORKDIR /web
COPY package.json package-lock.json ./
RUN npm ci

COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src

ARG VITE_OIDC_CLIENT_ID=csp-console
ENV VITE_API_URL=same-origin \
    VITE_OIDC_ISSUER=same-origin \
    VITE_OIDC_CLIENT_ID=${VITE_OIDC_CLIENT_ID}
RUN npm run build

# ── 2. Package Spring Boot API + static SPA bundle ──────────────────────────
FROM maven:3.9-eclipse-temurin-25 AS api-build

WORKDIR /build
COPY api/pom.xml ./pom.xml
RUN --mount=type=cache,target=/root/.m2 mvn -B -q dependency:go-offline

COPY api/src ./src
COPY --from=web-build /web/dist ./src/main/resources/static
RUN --mount=type=cache,target=/root/.m2 mvn -B -q clean package -DskipTests

RUN java -Djarmode=tools -jar target/csp-api-*.jar extract \
      --destination /build/app \
      --application-filename app.jar

# ── 3. Minimal Java 25 runtime ──────────────────────────────────────────────
FROM eclipse-temurin:25-jre-noble

RUN groupadd --system --gid 10001 csp \
 && useradd --system --uid 10001 --gid csp --home /app --shell /usr/sbin/nologin csp \
 && mkdir -p /app/var/evidence \
 && chown -R 10001:10001 /app

WORKDIR /app
COPY --from=api-build --chown=10001:10001 /build/app/lib ./lib
COPY --from=api-build --chown=10001:10001 /build/app/app.jar ./app.jar

# Demo fixtures: mock mode (MockIntegrations) and DemoSeed both read
# demo/fixtures relative to the working directory. The runtime image runs
# from /app, so the fixtures must be copied in — they are the fictional
# demo CSVs already public in the repo, no real data.
COPY --chown=10001:10001 demo ./demo

USER 10001:10001
EXPOSE 8080

ENV PORT=8080 \
    SPRING_PROFILES_ACTIVE=seed \
    CSP_OTP_STORE=memory \
    # OTP_ECHO / OTP_FIXED_CODE are never set here: a fixed sign-in code
    # baked into a public image hands every member account to anyone
    # who pulls it. They are local-only opt-ins.
    EVIDENCE_BASE_URL=same-origin \
    CSP_AUTH_SERVER_ENABLED=true \
    CSP_AUTH_SERVER_ISSUER_URI=auto \
    JAVA_OPTS="-XX:MaxRAMPercentage=70 -XX:+ExitOnOutOfMemoryError"

ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar app.jar"]
