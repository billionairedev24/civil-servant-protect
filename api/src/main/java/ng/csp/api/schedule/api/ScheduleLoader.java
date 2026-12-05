package ng.csp.api.schedule.api;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * Staging a schedule, then handing it to the job.
 *
 * <p>Two steps with a clear line between them, and the line is the point. Staging is synchronous
 * because the officer who pressed upload is entitled to know the file was received and is
 * well-formed. Loading is asynchronous because a million rows is minutes, and an HTTP request that
 * takes minutes is one that a proxy will cut, a browser will abandon, and an officer will retry —
 * producing a second million rows.
 *
 * <p>So the upload returns a batch reference immediately and the console watches it. That is a
 * change to the endpoint's contract, and a deliberate one.
 *
 * <p>Implemented by {@code ScheduleLoaderImpl}; callers inject this interface. The nested records
 * are the shapes callers read, so they live here, on the contract, rather than on the
 * implementation.
 */
public interface ScheduleLoader {

  /** One row of a payroll schedule, as it arrives. */
  public record Row(String serviceNo, String fullName, long amountMinor) {}

  public record Batch(
      UUID batchId, String state, int stagedCount, int matchedCount, int loadedCount,
      Instant startedAt, Instant finishedAt, String failure) {}

  /**
   * Write the rows down, fast, and say so.
   *
   * <p>A single JDBC batch insert with no lookups: the matching happens later, in SQL, against the
   * whole set at once. This is the part that has to be quick, because it is the part somebody is
   * waiting on.
   */
  public UUID stage(UUID cycleId, String filename, UUID uploadedBy, List<Row> rows);

  /**
   * Start the load: on another thread, after this one's transaction commits.
   *
   * <p>Both halves of that sentence are load-bearing, and each was a hang.
   *
   * <p>Spring Batch launches on the calling thread by default. Started inline, the job ran on the
   * Tomcat handler and the request waited for a million rows — and then deadlocked, because the
   * job's final step updates the same {@code schedule_batches} row that the request's own
   * transaction was still holding.
   *
   * <p>Started merely on another thread it would deadlock differently: the staged rows are not
   * committed yet, so the match step would see an empty table and declare the load finished. Hence
   * {@code afterCommit}, which is the only point at which the rows this job is about actually
   * exist.
   *
   * <p>The batch id is a job parameter, so each upload is its own job instance — two sponsors
   * loading at once do not collide, and restarting a failed load resumes that one.
   */
  public void launch(UUID batchId, UUID sponsorId, UUID cycleId, LocalDate period, String railRef);

  /** What the console polls while a load is running. */
  public Batch status(UUID batchId);
}
