try {
  const { loadConfig } = await import("./config.ts");
  const config = loadConfig();
  const { migrate } = await import("@salarivo/database");
  const schemaVersion = await migrate();
  const { buildApp } = await import("./app.ts");
  const app = await buildApp(config);
  await app.listen({ host: config.host, port: config.port });
  process.stdout.write(JSON.stringify({ event: "api_started", schemaVersion }) + "\n");
} catch {
  process.stderr.write("API startup failed.\n");
  process.exitCode = 1;
}
