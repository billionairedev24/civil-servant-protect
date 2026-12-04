package ng.csp.api;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@ConfigurationPropertiesScan
// Scheduling exists only for the demo IPPIS return job (DemoIppisReturnJob): nothing
// else in the app runs on a clock, and the job itself is gated to mock mode + the
// seed/demo profile, so it can never run in production.
@EnableScheduling
public class CspApiApplication {

  public static void main(String[] args) {
    SpringApplication.run(CspApiApplication.class, args);
  }
}
