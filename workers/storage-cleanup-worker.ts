/** Storage cleanup worker — drains `storage_redaction_queue`. */

export {
  drainStorageRedactionQueue,
  type DrainStats,
} from "@/lib/lgpd/storage-redaction-queue";
