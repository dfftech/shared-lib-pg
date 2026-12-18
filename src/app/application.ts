// application.ts
// A service: one config, one Database, one Kafka client, the Elysia app and the modules of the config.
//   const application = new Application(appConfig);     // config.ts of the app
//   await application.start();
// The constructor sets the config for the whole library (setAppConfig) and builds the parts from it.
// start():  Kafka log sink -> database (single / multi-tenant, tenant pools) -> tenant trigger consumer -> modules -> listen
// stop():   HTTP server -> tenant trigger consumer -> database -> last Kafka log flush   (also on SIGINT / SIGTERM)
// Modules come from config.modules, in order; a module is skipped when isEnabled is false or its name is in
// config.disabledModules. Each one is created with new Module(database) and registered.

import { Elysia, type AnyElysia } from "elysia";
import { setAppConfig, type AppConfig } from "../config/app-config.ts";
import { readConnectionTarget } from "../db/db-url.ts";
import { Database } from "../db/database.ts";
import type { Consumer } from "kafkajs";
import { KafkaClient, type KafkaInboundMessage } from "../kafka/kafka-client.ts";
import { KafkaLogSink } from "../kafka/kafka-log-sink.ts";
import { appLogger } from "../logging/app-logger.ts";
import { corsPlugin } from "../plugins/cors-plugin.ts";
import { appPlugin } from "../plugins/app-plugin.ts";
import { readErrorText } from "../utils/text-util.ts";
import { isModuleEnabled, type IModule } from "./module-types.ts";

function readErrorDiagnostics(error: unknown): Record<string, string | number> {
  if (error === null || typeof error !== "object") {
    return {};
  }
  const diagnostics: Record<string, string | number> = {};
  if ("name" in error && typeof error.name === "string") {
    diagnostics.error_name = error.name;
  }
  if ("stack" in error && typeof error.stack === "string") {
    diagnostics.error_stack = error.stack;
  }
  if ("code" in error && typeof error.code === "string") {
    diagnostics.error_code = error.code;
  }
  if ("errno" in error && (typeof error.errno === "number" || typeof error.errno === "string")) {
    diagnostics.error_errno = error.errno;
  }
  if ("syscall" in error && typeof error.syscall === "string") {
    diagnostics.error_syscall = error.syscall;
  }
  if ("address" in error && typeof error.address === "string") {
    diagnostics.error_address = error.address;
  }
  if ("port" in error && typeof error.port === "number") {
    diagnostics.error_port = error.port;
  }
  return diagnostics;
}

async function handleStopSignal(application: Application, signal: string): Promise<void> {
  appLogger.info("server: signal received", { signal });
  try {
    await application.stop();
  } catch (error) {
    const errorText = readErrorText(error);
    console.error(`server: stop failed: ${errorText}`);
  }
  process.exit(0);
}

export class Application {
  readonly config: AppConfig;

  readonly database: Database;

  readonly kafka: KafkaClient;

  readonly logSink: KafkaLogSink;
  private triggerConsumer: Consumer | null = null;

  readonly app: AnyElysia;

  private readonly modules: IModule[] = [];

  private isRegistered = false;

  private isStopping = false;

  constructor(config: AppConfig) {
    setAppConfig(config);
    this.config = config;
    this.database = new Database(config.db);
    this.kafka = new KafkaClient(config.kafka);
    this.logSink = new KafkaLogSink(config.kafka.log, this.kafka);
    const basePlugin = appPlugin();
    const cors = corsPlugin();
    this.app = new Elysia().use(cors).use(basePlugin);
  }

  /** Names of the registered modules. */
  get moduleNames(): string[] {
    const names: string[] = [];
    for (const definition of this.config.modules) {
      const isEnabled = isModuleEnabled(definition, this.config.disabledModules ?? []);
      if (isEnabled) {
        names.push(definition.name);
      }
    }
    return names;
  }

  /** Creates the enabled modules of the config and registers them on the app (once). */
  registerModules(): void {
    if (this.isRegistered) {
      return;
    }
    this.isRegistered = true;
    for (const definition of this.config.modules) {
      const isEnabled = isModuleEnabled(definition, this.config.disabledModules ?? []);
      if (!isEnabled) {
        appLogger.info("app: module disabled", { module: definition.name });
        continue;
      }
      const module = new definition.module(this.database);
      module.register(this.app);
      this.modules.push(module);
      appLogger.info("app: module registered", { module: definition.name });
    }
  }

  private async initDatabaseSafely(): Promise<void> {
    const startTime = Date.now();
    try {
      await this.database.init();
    } catch (error) {
      const errorText = readErrorText(error);
      const target = readConnectionTarget(this.config.db.url);
      appLogger.error("db: init failed, the next request that needs the database tries again", {
        error: errorText,
        ...readErrorDiagnostics(error),
        target,
        schema: this.database.schema,
        connect_timeout_ms: this.config.db.connectTimeoutMs,
        duration_ms: Date.now() - startTime,
      });
    }
  }

  /** One tenant trigger message: reloads that tenant (or all) from the tenants table. Errors are logged only. */
  private async handleTenantTrigger(message: KafkaInboundMessage): Promise<void> {
    const text = message.value ?? "";
    try {
      const tenantId = await this.database.upsertTenantPool(text);
      appLogger.info("db: tenant trigger handled", { topic: message.topic, tenant_id: tenantId });
    } catch (error) {
      const errorText = readErrorText(error);
      appLogger.error("db: tenant trigger failed", { topic: message.topic, error: errorText });
    }
  }
  /**
   * Consumes kafka.tenantTriggerTopic when set. Every instance needs every message (each has its own pool cache),
   * so the consumer group is unique per instance
   * (name ends with a random number).
   */
  private async startTenantTrigger(): Promise<void> {
    const topic = this.config.kafka.tenantTriggerTopic;
    if (topic === "") {
      return;
    }
    const randomNumber = Math.floor(Math.random() * 1_000_000_000);
    const groupId = `${this.config.serviceName}-tenant-trigger-${randomNumber}`;
    const onMessage = this.handleTenantTrigger.bind(this);
    try {
      this.triggerConsumer = await this.kafka.startConsumer({ topic, groupId, onMessage });
      appLogger.info("db: listening for tenant triggers", { topic });
    } catch (error) {
      const errorText = readErrorText(error);
      appLogger.error("db: tenant trigger consumer failed to start", { topic, error: errorText });
    }
  }
  private async stopTenantTrigger(): Promise<void> {
    const consumer = this.triggerConsumer;
    this.triggerConsumer = null;
    if (consumer === null) {
      return;
    }
    try {
      await consumer.disconnect();
    } catch (error) {
      const errorText = readErrorText(error);
      appLogger.warn("db: tenant trigger consumer stop failed", { error: errorText });
    }
  }
  /** Starts the service (see the file header). */
  async start(): Promise<void> {
    await this.logSink.start();
    await this.initDatabaseSafely();
    await this.startTenantTrigger();
    this.registerModules();
    const server = this.config.server;
    this.app.listen({ port: server.port, hostname: server.hostname });
    appLogger.info("server: started", { port: server.port, hostname: server.hostname, modules: this.moduleNames });
    if (server.isSignalHandled) {
      const onSigint = handleStopSignal.bind(null, this, "SIGINT");
      const onSigterm = handleStopSignal.bind(null, this, "SIGTERM");
      process.once("SIGINT", onSigint);
      process.once("SIGTERM", onSigterm);
    }
  }

  /** Stops the HTTP server, closes the database and sends the last Kafka logs. */
  async stop(): Promise<void> {
    if (this.isStopping) {
      return;
    }
    this.isStopping = true;
    appLogger.info("server: stopping");
    await this.app.stop();
    await this.stopTenantTrigger();
    await this.database.close();
    appLogger.info("server: stopped");
    await this.logSink.stop();
    this.isStopping = false;
  }
}
