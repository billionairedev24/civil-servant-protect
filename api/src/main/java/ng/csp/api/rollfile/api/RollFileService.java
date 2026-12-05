package ng.csp.api.rollfile.api;

import java.io.InputStream;
import java.time.Instant;
import java.util.UUID;

/**
 * Produce the roll file for a finished load, and hand it back later.
 *
 * <p>Runs at the end of the load job, after the rows have reached their final states — before that
 * the file would be a snapshot of work in progress, which is a different and much less useful
 * document.
 *
 * <p>Implemented by {@code RollFileServiceImpl}; callers inject this interface. The nested records
 * are the shapes callers read, so they live here, on the contract, rather than on the
 * implementation.
 */
public interface RollFileService {

  /**
   * Render, sign, store, record. Never throws.
   *
   * <p>A load that posted a million contributions correctly and then could not reach the bucket is
   * not a failed load, and turning it into one — rolling back real money to punish a storage
   * outage — would be a worse outcome than the problem. So the failure is caught, written to
   * {@code roll_file_error} where the console can show it, and left for somebody to retry.
   *
   * <p>The distinction that column draws is the point: null means nothing was attempted, a message
   * means it was attempted and this is why there is no file. Leaving the keys null for both would
   * make a storage outage look exactly like a batch from before this feature existed.
   */
  public void produce(UUID batchId);

  /** What the console needs to show, and what a download needs to find. */
  public record Stored(
      String objectKey,
      String signatureKey,
      String sha256,
      Long byteSize,
      Instant signedAt,
      String error) {}

  /**
   * The batch's roll file, or a reason there is none.
   *
   * <p>Read under the caller's own scope, so a sponsor asking about a batch that is not theirs gets
   * nothing — the row-level policy on {@code schedule_batches} already keys on the cycle's sponsor.
   */
  public Stored describe(UUID batchId);

  /** The file itself. */
  public InputStream open(UUID batchId);

  /** The detached signature. */
  public InputStream openSignature(UUID batchId);

  /** Published so that a signature can be checked without asking us for anything. */
  public String publicKey();
}
