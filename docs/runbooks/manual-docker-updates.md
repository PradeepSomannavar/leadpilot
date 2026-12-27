# Manual Docker updates

LeadPilot updates and rollbacks are managed on the server. The in-app version screen is informational.

1. Read the release notes between the installed and target versions. Back up the database,
   deployment configuration and persistent volumes. Verify that you can restore the backup.
2. Record the current image versions. Set the deployment's `APP_IMAGE`, `WORKER_IMAGE`,
   `SCHEDULER_IMAGE`, and, if the telephony profile is enabled, `VOICE_AGENT_IMAGE` to the
   matching published release images for your registry. Use explicit version tags and keep
   every enabled service on the same release.
3. If the release changes the database, follow its upgrade instructions. The manual
   Compose update does not apply schema changes.
4. Use the same Compose files, environment file, project name and profiles as the existing
   deployment. For example, for an installation using the Traefik override:

   ```bash
   docker compose -f docker-compose.prod.yml -f docker-compose.traefik.yml --env-file .env config --images
   docker compose -f docker-compose.prod.yml -f docker-compose.traefik.yml --env-file .env pull
   docker compose -f docker-compose.prod.yml -f docker-compose.traefik.yml --env-file .env up -d
   docker compose -f docker-compose.prod.yml -f docker-compose.traefik.yml --env-file .env ps
   ```

5. Check that the public site responds, sign in, and verify the core workflows your installation
   uses, including background processing and messaging.

For an image-only rollback, restore the prior image references and repeat the Compose commands.
If the release changed the database, first confirm that the old images are compatible with
the new schema. If they are not, use the release's rollback instructions or your verified backup
and account for any data written after that backup.
