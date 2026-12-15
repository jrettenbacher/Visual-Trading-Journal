import { runMigrations } from "./migrate.ts";

runMigrations()
  .then(() => console.log("Migrationen angewendet"))
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
