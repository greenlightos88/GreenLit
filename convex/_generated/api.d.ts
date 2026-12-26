/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as aiAccount from "../aiAccount.js";
import type * as aiStore from "../aiStore.js";
import type * as anthropic from "../anthropic.js";
import type * as canon from "../canon.js";
import type * as compilerPersistence from "../compilerPersistence.js";
import type * as connector from "../connector.js";
import type * as domain_compiler_breakdown from "../domain/compiler/breakdown.js";
import type * as domain_compiler_builders from "../domain/compiler/builders.js";
import type * as domain_compiler_compose from "../domain/compiler/compose.js";
import type * as domain_compiler_gates from "../domain/compiler/gates.js";
import type * as domain_compiler_production from "../domain/compiler/production.js";
import type * as domain_compiler_profiles from "../domain/compiler/profiles.js";
import type * as domain_compiler_sections from "../domain/compiler/sections.js";
import type * as domain_compiler_staleness from "../domain/compiler/staleness.js";
import type * as domain_compiler_types from "../domain/compiler/types.js";
import type * as domain_connector_protocol from "../domain/connector/protocol.js";
import type * as domain_connector_tools from "../domain/connector/tools.js";
import type * as domain_delivery_reviewNotes from "../domain/delivery/reviewNotes.js";
import type * as domain_delivery_types from "../domain/delivery/types.js";
import type * as domain_graph_canon from "../domain/graph/canon.js";
import type * as domain_graph_types from "../domain/graph/types.js";
import type * as domain_inference_catalog from "../domain/inference/catalog.js";
import type * as domain_inference_chat from "../domain/inference/chat.js";
import type * as domain_inference_vault from "../domain/inference/vault.js";
import type * as domain_interpret_canonize from "../domain/interpret/canonize.js";
import type * as domain_interpret_deterministic from "../domain/interpret/deterministic.js";
import type * as domain_interpret_types from "../domain/interpret/types.js";
import type * as domain_screenplay_compile from "../domain/screenplay/compile.js";
import type * as domain_screenplay_fdx from "../domain/screenplay/fdx.js";
import type * as domain_screenplay_fountain from "../domain/screenplay/fountain.js";
import type * as domain_screenplay_types from "../domain/screenplay/types.js";
import type * as domain_screenplay_validate from "../domain/screenplay/validate.js";
import type * as domain_writing_extraction from "../domain/writing/extraction.js";
import type * as domain_writing_lines from "../domain/writing/lines.js";
import type * as domain_writing_memory from "../domain/writing/memory.js";
import type * as domain_writing_packed from "../domain/writing/packed.js";
import type * as domain_writing_partList from "../domain/writing/partList.js";
import type * as domain_writing_patchParts from "../domain/writing/patchParts.js";
import type * as domain_writing_reading from "../domain/writing/reading.js";
import type * as domain_writing_review from "../domain/writing/review.js";
import type * as domain_writing_scenes from "../domain/writing/scenes.js";
import type * as domain_writing_story from "../domain/writing/story.js";
import type * as domain_writing_text from "../domain/writing/text.js";
import type * as exports from "../exports.js";
import type * as factStore from "../factStore.js";
import type * as fragments from "../fragments.js";
import type * as http from "../http.js";
import type * as identity from "../identity.js";
import type * as interpret from "../interpret.js";
import type * as keys from "../keys.js";
import type * as preferences from "../preferences.js";
import type * as projects from "../projects.js";
import type * as quality from "../quality.js";
import type * as reader from "../reader.js";
import type * as readerAction from "../readerAction.js";
import type * as reviews from "../reviews.js";
import type * as snapshot from "../snapshot.js";
import type * as story from "../story.js";
import type * as users from "../users.js";
import type * as workspace from "../workspace.js";
import type * as writing from "../writing.js";
import type * as writingStore from "../writingStore.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  aiAccount: typeof aiAccount;
  aiStore: typeof aiStore;
  anthropic: typeof anthropic;
  canon: typeof canon;
  compilerPersistence: typeof compilerPersistence;
  connector: typeof connector;
  "domain/compiler/breakdown": typeof domain_compiler_breakdown;
  "domain/compiler/builders": typeof domain_compiler_builders;
  "domain/compiler/compose": typeof domain_compiler_compose;
  "domain/compiler/gates": typeof domain_compiler_gates;
  "domain/compiler/production": typeof domain_compiler_production;
  "domain/compiler/profiles": typeof domain_compiler_profiles;
  "domain/compiler/sections": typeof domain_compiler_sections;
  "domain/compiler/staleness": typeof domain_compiler_staleness;
  "domain/compiler/types": typeof domain_compiler_types;
  "domain/connector/protocol": typeof domain_connector_protocol;
  "domain/connector/tools": typeof domain_connector_tools;
  "domain/delivery/reviewNotes": typeof domain_delivery_reviewNotes;
  "domain/delivery/types": typeof domain_delivery_types;
  "domain/graph/canon": typeof domain_graph_canon;
  "domain/graph/types": typeof domain_graph_types;
  "domain/inference/catalog": typeof domain_inference_catalog;
  "domain/inference/chat": typeof domain_inference_chat;
  "domain/inference/vault": typeof domain_inference_vault;
  "domain/interpret/canonize": typeof domain_interpret_canonize;
  "domain/interpret/deterministic": typeof domain_interpret_deterministic;
  "domain/interpret/types": typeof domain_interpret_types;
  "domain/screenplay/compile": typeof domain_screenplay_compile;
  "domain/screenplay/fdx": typeof domain_screenplay_fdx;
  "domain/screenplay/fountain": typeof domain_screenplay_fountain;
  "domain/screenplay/types": typeof domain_screenplay_types;
  "domain/screenplay/validate": typeof domain_screenplay_validate;
  "domain/writing/extraction": typeof domain_writing_extraction;
  "domain/writing/lines": typeof domain_writing_lines;
  "domain/writing/memory": typeof domain_writing_memory;
  "domain/writing/packed": typeof domain_writing_packed;
  "domain/writing/partList": typeof domain_writing_partList;
  "domain/writing/patchParts": typeof domain_writing_patchParts;
  "domain/writing/reading": typeof domain_writing_reading;
  "domain/writing/review": typeof domain_writing_review;
  "domain/writing/scenes": typeof domain_writing_scenes;
  "domain/writing/story": typeof domain_writing_story;
  "domain/writing/text": typeof domain_writing_text;
  exports: typeof exports;
  factStore: typeof factStore;
  fragments: typeof fragments;
  http: typeof http;
  identity: typeof identity;
  interpret: typeof interpret;
  keys: typeof keys;
  preferences: typeof preferences;
  projects: typeof projects;
  quality: typeof quality;
  reader: typeof reader;
  readerAction: typeof readerAction;
  reviews: typeof reviews;
  snapshot: typeof snapshot;
  story: typeof story;
  users: typeof users;
  workspace: typeof workspace;
  writing: typeof writing;
  writingStore: typeof writingStore;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
