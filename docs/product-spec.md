> **Nota (27 nov 2026): documento parcialmente superado.** El producto se llama **Mason** y su visión vigente es
> `docs/vision-and-phases.md` (portal interno de APIs con gobierno e IA). Ante cualquier contradicción prevalece ese
> documento. En concreto:
>
> - **Posicionamiento:** Mason no es un entorno de desarrollo/cliente de APIs; Playground, mock y generación sirven al
>   catálogo y al ciclo de vida.
> - **Fases:** MCP y agentes (§3.2, §3.3, §4.2, §4.3, §5.3, §5.4) pasan a la fase 5; el orden de §10 queda sustituido por
>   el de la visión (catálogo → gobierno → IA → agentes).
> - **Modelo comercial (§12):** precios hipotéticos, no vigentes; es una pregunta abierta.
> - **Sigue vigente:** contract-first, arquitectura hexagonal generada (§7), regeneración segura, linter, mock, contract
>   tests y gestión de secretos por referencia.

# AI API Studio --- Product Specification (histórico)

**Version:** 1.0\
**Status:** Product concept\
**Product category:** AI API design, contract management, testing, and
code generation\
**Positioning:** The contract-first development environment for AI APIs,
agents, and MCP servers.

## 1. Product vision

AI API Studio is a development platform for designing, defining,
validating, testing, documenting, and generating implementations of
AI-enabled services.

It combines an API design workspace with AI-native capabilities.
Developers can define HTTP APIs, AI agents, and Model Context Protocol
(MCP) servers; establish machine-readable contracts; test their
behavior; and generate production-oriented project scaffolding.

The product follows a **contract-first** approach: the contract is the
source of truth. Implementations, documentation, mock servers, and
contract tests are derived artifacts.

### 1.1 Value proposition

Turn an idea or service definition into:

1.  A validated, versioned contract.
2.  A runnable implementation scaffold.
3.  A mock server for parallel development.
4.  A test suite that verifies contract conformance.
5.  Human-readable and machine-readable documentation.
6.  A reusable entry in an organization's AI service catalog.

### 1.2 Target users

-   AI Engineers and Backend Engineers.
-   Teams building LLM-powered applications and agents.
-   Platform Engineering and Developer Experience teams.
-   Organizations standardizing internal AI services.
-   Consultancies and software vendors delivering AI solutions.
-   Enterprise teams operating MCP servers and tool ecosystems.

## 2. Product principles

1.  **Contract-first:** contracts are authoritative; generated code is
    derived.
2.  **Standards-based:** use established standards where they exist.
3.  **AI-native:** model agents, tools, prompts, streaming, and
    evaluations as first-class concepts.
4.  **Framework-agnostic contracts:** do not bind the internal domain
    model to one runtime or framework.
5.  **Hexagonal generated architecture:** generated Python applications
    follow Ports and Adapters (Hexagonal Architecture).
6.  **Reproducible generation:** the same contract and generator version
    should produce predictable output.
7.  **Safe regeneration:** generated updates must not overwrite
    developer-owned business logic.
8.  **Portable by default:** users can export contracts and generated
    projects without depending on the hosted platform.
9.  **Local-first option:** core design and generation workflows should
    be usable locally; enterprise collaboration can be hosted or
    self-managed.

## 3. Core resource types

AI API Studio manages three primary resource types.

### 3.1 HTTP APIs

HTTP services that expose AI or conventional application capabilities.

Examples: - Chat and completion endpoints. - RAG query endpoints. -
Document extraction endpoints. - Agent execution endpoints. - Evaluation
and feedback endpoints.

**Contract standard:** OpenAPI Specification (OAS), with JSON Schema for
data models.

### 3.2 AI agents

Agents are modeled as declarative resources, independently of the
framework used to execute them.

An agent definition may include: - Name, description, and version. -
Instructions and system prompt references. - Model provider and model
configuration. - Input and output schemas. - Tools and tool
permissions. - State and session behavior. - Memory configuration. -
Execution limits, timeout, and retry policy. - Human approval
requirements. - Streaming and event behavior. - Error model and
observability metadata.

AI API Studio should not assume that all agents use the same
orchestration framework. Framework-specific execution adapters can be
added separately.

### 3.3 MCP servers

MCP servers expose capabilities through the Model Context Protocol.

The designer should support: - Server metadata and version. - Tools and
their input schemas. - Tool annotations and behavioral hints where
supported by the selected MCP revision. - Resources and resource
templates. - Prompts and prompt arguments. - Transport configuration. -
Authentication and authorization configuration. - Capability negotiation
and protocol compatibility. - Server instructions and operational
metadata.

MCP is a distinct protocol and must not be represented as if it were
merely an OpenAPI extension.

## 4. Product modules

### 4.1 API Contract Designer

A visual and text-based editor for OpenAPI contracts.

Capabilities: - Create and edit API documents. - Define paths,
operations, HTTP methods, parameters, request bodies, responses, and
headers. - Define reusable schemas and components. - Configure security
schemes and requirements. - Define examples, descriptions, tags, and
operation identifiers. - Edit YAML or JSON directly. - Navigate between
visual and source editing modes. - Import and export OpenAPI
documents. - Validate contracts continuously.

Initial target: OpenAPI 3.1 compatibility, with an extensible parser and
validation layer for later OAS versions. Do not claim full support for a
version until the parser, validator, UI, and generator have been tested
against it.

### 4.2 Agent Designer

A declarative editor for AI agent definitions.

Capabilities: - Define agent metadata and lifecycle. - Configure
provider and model. - Define system instructions and prompt
references. - Define typed inputs and outputs. - Attach tools and
specify their schemas. - Configure tool authorization and execution
constraints. - Define state/session behavior. - Configure streaming. -
Define timeout, retry, and token limits. - Define human-in-the-loop
checkpoints. - Export the agent definition independently of a runtime. -
Generate integration code through runtime-specific adapters.

### 4.3 MCP Server Designer

A dedicated editor for MCP servers.

Capabilities: - Define server metadata. - Create and edit Tools,
Resources, Resource Templates, and Prompts. - Define JSON Schema input
contracts. - Configure supported transports. - Configure authentication
and authorization. - Inspect protocol capabilities. - Validate
definitions against a selected MCP specification revision. - Connect to
an existing MCP server and inspect its exposed capabilities, subject to
authorization. - Generate a Python MCP server project using the official
Python SDK or a compatible supported SDK version.

### 4.4 Code Generator

Generate runnable project scaffolding from validated contracts and
resource definitions.

Initial targets: - Python + FastAPI for HTTP APIs. - Python MCP SDK for
MCP servers. - Optional agent-runtime integrations through pluggable
adapters.

The generator must produce a **Hexagonal Architecture (Ports and
Adapters)** project. See Section 7.

Capabilities: - Generate typed request and response models. - Generate
inbound adapters such as FastAPI routers. - Generate application use
cases and port interfaces. - Generate outbound adapter interfaces and
optional implementations. - Generate dependency wiring and composition
root. - Generate configuration templates. - Generate contract and unit
test scaffolding. - Generate Docker and local development
configuration. - Generate OpenTelemetry instrumentation hooks. - Support
dry-run and diff preview. - Record generator version and source contract
revision. - Regenerate safely without overwriting developer-owned code.

### 4.5 API Playground

An interactive client for executing HTTP and AI service requests.

Capabilities: - Collections and folders. - HTTP methods, URLs, headers,
query parameters, and request bodies. - Authentication helpers. -
Environment variables. - Pre-request and post-response scripts, subject
to sandboxing. - JSON and raw body editors. - Response headers, status,
timing, and body inspection. - SSE and token-stream inspection. -
WebSocket support where applicable. - Request history. - Save requests
as reusable examples. - Run collections and test suites.

AI-specific capabilities: - Compare the same request across multiple
model providers. - Display token usage and estimated cost when
available. - Inspect structured output. - Inspect tool-call requests and
results when exposed by the target service. - Display agent execution
events when the service provides them. - Inspect RAG retrieval results
when exposed by the target service.

### 4.6 Contract Importer and Exporter

Supported import sources should include: - OpenAPI JSON and YAML. - JSON
Schema. - Postman collections. - MCP server connections and capability
discovery. - OpenAI-compatible tool definitions. - Existing project
metadata through future integrations.

Import must preserve source information where possible and report
unsupported or lossy conversions explicitly.

Exports: - OpenAPI JSON/YAML. - JSON Schema. - MCP definitions where
supported by the protocol. - Postman collections where conversion is
meaningful. - Generated source projects. - Documentation bundles.

### 4.7 Contract Validator and Linter

Validation layers:

**Structural validation** - Document syntax and schema validity. -
Supported OpenAPI version. - Valid references and component reuse. -
Valid request and response definitions.

**Quality linting** - Naming conventions. - Missing descriptions and
examples. - Missing error responses. - Inconsistent operation
identifiers. - Incomplete security declarations. - Unbounded pagination
or payload sizes where relevant.

**AI-specific linting** - Tool input schemas that are missing or
ambiguous. - Unclear agent input/output contracts. - Missing execution
limits. - Missing timeout or cancellation behavior. - Structured outputs
without an explicit schema. - Missing error behavior for model/provider
failures. - Missing policy declarations for sensitive tools.

Rules should be configurable by project and organization.

### 4.8 Mock Server

Generate a mock server from an API contract.

Capabilities: - Return example responses from the contract. - Generate
schema-conforming example payloads. - Allow users to configure
deterministic scenarios. - Simulate status codes and error responses. -
Support basic streaming scenarios. - Make mock endpoints available to
frontend and agent developers before the real service exists.

Mock behavior must be deterministic when configured as such and clearly
distinguish generated examples from production data.

### 4.9 Contract Testing

Generate and execute tests that verify implementation conformance.

Capabilities: - Request validation. - Response validation. - Schema
conformance. - Status code and header checks. - Required-field
validation. - Regression suites. - Environment-specific execution. -
Test data and fixtures. - CI-friendly command-line execution and
machine-readable reports.

AI-specific tests: - Structured-output schema conformance. - Tool
argument validation. - Agent input/output contract checks. - Streaming
event shape validation. - Evaluation datasets and configurable scorers
as an optional extension.

Contract tests should not claim to prove semantic correctness of model
responses. Semantic evaluations are a separate concern.

### 4.10 Contract Governance and Versioning

Capabilities: - Version contracts and resource definitions. - Compare
revisions. - Detect breaking and non-breaking changes. - Track
deprecations. - Maintain changelogs. - Link generated code to source
contract revisions. - Integrate with Git. - Support pull-request
workflows in a later phase.

### 4.11 Environment and Secrets Management

Environment support: - Local. - Development. - Staging. - Production. -
Custom environments.

Capabilities: - Base URLs and environment variables. -
Environment-specific authentication. - Secret references. - Encrypted
secret storage for hosted deployments. - Local secret files excluded
from version control. - Secret redaction in logs and exports. -
Role-based access to sensitive environments.

AI API Studio must never export actual secret values inside collections,
generated source, or documentation.

### 4.12 Documentation Portal and AI Service Registry

A searchable catalog of APIs, agents, and MCP servers.

Capabilities: - Service discovery. - Contract and version browsing. -
Endpoint and tool documentation. - Ownership and lifecycle metadata. -
Examples and test status. - Dependencies between services. - Links to
repositories and deployments. - Access policies and visibility controls.

The registry can evolve into an internal Developer Portal for AI
services.

### 4.13 Team Workspace

Capabilities: - Organizations, workspaces, and projects. - User roles
and permissions. - Shared collections and environments. - Contract
review and approval. - Activity history and audit events. - SSO and
advanced RBAC in enterprise editions. - Self-hosted deployment options.

## 5. AI-native differentiators

### 5.1 AI Contract Assistant

Users can describe an API in natural language and ask the assistant to
propose: - Endpoints and HTTP methods. - Request and response schemas. -
Error responses. - Authentication requirements. - Examples and
descriptions. - OpenAPI documents. - Agent and MCP definitions.

The assistant must produce a reviewable proposal. It must never silently
modify an approved contract.

All AI-generated changes should be shown as a diff and require explicit
user acceptance.

### 5.2 Multi-model Playground

Send equivalent inputs to multiple providers and compare: - Output
content. - Latency. - Input and output tokens. - Estimated cost. -
Structured-output validity. - Configurable evaluation scores.

Provider-specific features must be represented explicitly rather than
hidden behind a false assumption of complete provider equivalence.

### 5.3 Agent Debugger

Where the target runtime exposes execution events or traces, display: -
Agent execution steps. - Model calls. - Tool calls and arguments. - Tool
results. - Timing per step. - Token usage and cost, when available. -
Errors and retries. - State transitions.

AI API Studio should integrate with tracing standards such as
OpenTelemetry rather than require a proprietary instrumentation format.

### 5.4 MCP Explorer

Connect to an MCP server and: - Discover server capabilities. - List
tools, resources, resource templates, and prompts. - Inspect input
schemas. - Invoke tools interactively. - Read resources. - Render
prompts with arguments. - Inspect protocol errors and capability
negotiation.

All connections and tool invocations must respect the server's
authentication and authorization model.

## 6. Standards and interoperability

Do not force every resource into OpenAPI. Use the standard appropriate
to each resource type.

  -----------------------------------------------------------------------
  Concern                             Standard or format
  ----------------------------------- -----------------------------------
  HTTP API contracts                  OpenAPI Specification

  Data contracts                      JSON Schema

  Agent definitions                   AI API Studio declarative model,
                                      with runtime adapters

  Tool interoperability               Model Context Protocol

  Event-driven APIs                   AsyncAPI

  Multi-step API workflows            Arazzo

  OpenAI tool calling                 OpenAI-compatible tool definitions

  Telemetry                           OpenTelemetry
  -----------------------------------------------------------------------

The product should maintain a **Canonical Internal Model** that
represents common concepts without erasing protocol-specific semantics.

Conceptual architecture:

``` text
                         AI API STUDIO
                               |
                      Canonical Internal Model
                               |
             +-----------------+-----------------+
             |                 |                 |
          HTTP APIs          Agents          MCP Servers
             |                 |                 |
          OpenAPI          Agent Model        MCP Model
             |                 |                 |
             +-----------------+-----------------+
                               |
                    Validation / Governance
                               |
                       Code Generation
                               |
             +-----------------+-----------------+
             |                 |                 |
          FastAPI         Agent Adapters      MCP SDK
```

Conversion between formats must report unsupported features and semantic
loss. The canonical model must not pretend that OpenAPI, MCP, and agent
definitions are interchangeable.

## 7. Generated project architecture: Hexagonal Architecture

**This is a mandatory requirement.** Generated Python projects must
follow Hexagonal Architecture, also known as Ports and Adapters.

The architecture separates business rules from infrastructure and
delivery mechanisms. FastAPI, MCP transports, databases, model
providers, and external tools must remain adapters around the
application core.

### 7.1 Architectural rules

1.  The domain layer must not depend on FastAPI, Pydantic transport
    models, database clients, model SDKs, or MCP SDK classes.
2.  The application layer defines use cases and the ports they require.
3.  Inbound adapters translate external requests into application
    commands and map results to protocol responses.
4.  Outbound adapters implement application ports for infrastructure
    such as LLM providers, vector stores, databases, and external APIs.
5.  Dependency wiring belongs in the composition root.
6.  Dependencies point inward: adapters depend on application/domain
    abstractions, never the reverse.
7.  Generated transport models must be distinct from domain entities
    where their semantics differ.
8.  Business logic must not be generated as empty endpoint handlers or
    embedded in routers.
9.  Generated files and developer-owned files must be clearly separated.
10. Regeneration must preserve developer-owned code and report
    conflicts.

### 7.2 Recommended generated directory structure

``` text
customer-agent/
├── pyproject.toml
├── README.md
├── Dockerfile
├── docker-compose.yml
├── .env.example
├── src/
│   └── customer_agent/
│       ├── domain/
│       │   ├── entities/
│       │   ├── value_objects/
│       │   ├── events/
│       │   ├── exceptions/
│       │   └── services/
│       │
│       ├── application/
│       │   ├── commands/
│       │   ├── queries/
│       │   ├── use_cases/
│       │   ├── ports/
│       │   │   ├── inbound/
│       │   │   └── outbound/
│       │   ├── dto/
│       │   └── services/
│       │
│       ├── adapters/
│       │   ├── inbound/
│       │   │   ├── http/
│       │   │   │   ├── routers/
│       │   │   │   ├── schemas/
│       │   │   │   ├── dependencies/
│       │   │   │   └── exception_handlers.py
│       │   │   └── mcp/
│       │   │       ├── server.py
│       │   │       ├── tools/
│       │   │       ├── resources/
│       │   │       └── prompts/
│       │   │
│       │   └── outbound/
│       │       ├── llm/
│       │       ├── vector_store/
│       │       ├── persistence/
│       │       ├── external_apis/
│       │       └── observability/
│       │
│       ├── infrastructure/
│       │   ├── config/
│       │   ├── logging/
│       │   ├── telemetry/
│       │   └── security/
│       │
│       ├── bootstrap/
│       │   ├── container.py
│       │   └── app_factory.py
│       │
│       └── main.py
│
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── contract/
│   └── architecture/
│
└── contracts/
    ├── openapi.yaml
    ├── json-schemas/
    └── agent-definition.yaml
```

The generator may adapt the exact tree to the project type. For example,
an MCP-only server need not contain HTTP routers. The architectural
boundaries and dependency rules remain mandatory.

### 7.3 Layer responsibilities

#### Domain

Contains enterprise business concepts and rules: - Entities. - Value
objects. - Domain services. - Domain events. - Domain exceptions.

It must be framework-independent and contain no transport or
infrastructure code.

#### Application

Orchestrates use cases: - Commands and queries. - Use cases. - Inbound
and outbound port interfaces. - Application DTOs. - Transaction and
orchestration boundaries.

Example inbound ports: - `ExecuteAgent` - `GetConversation` -
`SubmitFeedback`

Example outbound ports: - `LLMProvider` - `ConversationRepository` -
`KnowledgeRetriever` - `ToolExecutor` - `EventPublisher`

#### Inbound adapters

Translate external protocols into application calls: - FastAPI
routers. - MCP server handlers. - CLI handlers. - Future
message-consumer adapters.

They validate transport-level data, map it to application commands,
invoke inbound ports, and translate results into protocol responses.

#### Outbound adapters

Implement application-defined ports: - OpenAI, Anthropic, and Google
model clients. - Vector database clients. - SQL repositories. - External
HTTP clients. - MCP client integrations. - Telemetry exporters.

The application layer must depend on port abstractions, not these
concrete implementations.

#### Infrastructure

Contains technical configuration and cross-cutting mechanisms: -
Configuration loading. - Logging. - Telemetry setup. - Security
utilities. - Infrastructure-specific setup.

#### Bootstrap / composition root

Creates concrete adapters, injects them into application use cases, and
builds the runtime applications.

Dependency wiring must be explicit and testable.

### 7.4 Example: request flow

``` text
HTTP Request
    |
    v
FastAPI Router
(Inbound Adapter)
    |
    v
Request -> Application Command
    |
    v
ExecuteAgent Use Case
(Application)
    |
    +------> AgentRepository Port
    |                 |
    |                 v
    |          SQL Adapter
    |
    +------> LLMProvider Port
    |                 |
    |                 v
    |          Model Provider Adapter
    |
    +------> ToolExecutor Port
                      |
                      v
                Tool Adapter
    |
    v
Application Result
    |
    v
Response Mapping
    |
    v
HTTP Response
```

The same use case may be invoked through an MCP adapter, a REST adapter,
or a message consumer without moving business logic into those adapters.

### 7.5 Generated code ownership and regeneration

Use explicit ownership boundaries:

-   `generated/` or generator-marked files: fully generator-owned and
    safe to replace.
-   `domain/`, application use-case implementations, and custom
    adapters: developer-owned unless explicitly marked otherwise.
-   Extension points: stable interfaces and registration mechanisms for
    custom behavior.

A practical alternative is to generate stable interfaces and example
implementations separately, rather than regenerate entire
developer-owned directories.

The generator must: - Track contract and generator versions. - Produce a
generation manifest. - Offer dry-run and diff modes. - Detect edits to
generator-owned files. - Refuse destructive overwrites by default. -
Report unresolved merge conflicts. - Support deterministic output.

### 7.6 Architecture validation

Generated projects should include automated architecture tests that
verify: - Domain imports no adapters or frameworks. - Application
imports no concrete outbound adapters. - Inbound adapters call
application ports/use cases. - Outbound adapters implement application
ports. - Dependency wiring is isolated in bootstrap. - No forbidden
dependency cycles exist.

Use Python tooling such as `import-linter` or equivalent architecture
checks.

### 7.7 Code generation quality gates

A generated project is considered valid only when: - Dependencies
install successfully. - Static type checks pass. - Linting passes. -
Unit tests pass. - Architecture tests pass. - Contract tests pass. - The
application starts locally. - Generated OpenAPI matches the source
contract within documented supported semantics.

## 8. Main user journeys

### 8.1 Create an HTTP API from scratch

``` text
Create Project
    -> Create API Contract
    -> Define Endpoints
    -> Define Request/Response Schemas
    -> Configure Security
    -> Validate Contract
    -> Generate Hexagonal FastAPI Project
    -> Run Locally
    -> Execute Contract Tests
```

### 8.2 Create an agent and expose it over HTTP

``` text
Create Agent Definition
    -> Configure Model and Instructions
    -> Define Inputs and Outputs
    -> Attach Tools
    -> Configure Execution Policies
    -> Define HTTP Exposure
    -> Generate FastAPI Adapters and Application Ports
    -> Implement Use Cases and Outbound Adapters
    -> Test Agent
```

### 8.3 Create an MCP server

``` text
Create MCP Server
    -> Define Server Metadata
    -> Define Tools / Resources / Prompts
    -> Define Input Schemas
    -> Configure Transport and Authorization
    -> Validate MCP Definition
    -> Generate Hexagonal Python Project
    -> Implement Application Use Cases
    -> Connect and Test
```

### 8.4 Import an existing API

``` text
Import OpenAPI / Connect to MCP Server
    -> Parse Source
    -> Validate and Report Limitations
    -> Map to Canonical Model
    -> Edit Contract
    -> Generate or Export
```

## 9. Non-functional requirements

  -----------------------------------------------------------------------
  Area                                Requirement
  ----------------------------------- -----------------------------------
  Security                            Encrypted secrets, least privilege,
                                      secure defaults

  Privacy                             Local and self-hosted deployment
                                      options

  Portability                         Export contracts and generated
                                      source

  Extensibility                       Pluggable providers, runtimes, and
                                      generators

  Performance                         Asynchronous test execution and
                                      streaming support

  Reliability                         Reproducible generation and
                                      deterministic validation

  Compatibility                       Explicitly versioned protocol and
                                      generator support

  Usability                           Visual and source editors

  Observability                       OpenTelemetry-compatible
                                      instrumentation

  Governance                          Audit events, RBAC, and contract
                                      history

  Maintainability                     Modular architecture and automated
                                      architecture tests
  -----------------------------------------------------------------------

## 10. MVP scope and roadmap

### Phase 1 --- Contract-first HTTP API development

Priority: P0.

-   Project and workspace basics.
-   OpenAPI editor and YAML/JSON editing.
-   JSON Schema support.
-   Import and export OpenAPI.
-   Contract validation and linting.
-   FastAPI code generation using Hexagonal Architecture.
-   Generated Pydantic transport models.
-   API Playground.
-   Environment variables and local secret references.
-   Mock server.
-   Basic contract tests.
-   Generated project tests and architecture checks.

### Phase 2 --- MCP and agent definitions

Priority: P1.

-   MCP Server Designer.
-   MCP Tools, Resources, and Prompts.
-   MCP connection and capability explorer.
-   Python MCP server generation using Hexagonal Architecture.
-   Agent declarative model.
-   Agent-to-HTTP exposure.
-   Agent runtime adapters.
-   Streaming inspection.

### Phase 3 --- Team engineering workflows

Priority: P1/P2.

-   Contract versioning and diff.
-   Breaking-change detection.
-   Git integration.
-   Shared workspaces.
-   Contract review and approval.
-   CI command-line tooling.
-   Registry of APIs, agents, and MCP servers.

### Phase 4 --- Advanced AI engineering

Priority: P2.

-   AI Contract Assistant.
-   Multi-model Playground.
-   Agent Debugger.
-   Evaluation datasets and runners.
-   RAG inspection.
-   Advanced governance and security policies.
-   Enterprise SSO, RBAC, audit, and self-hosting.

## 11. Suggested technical architecture for AI API Studio itself

The product's own implementation should also be modular and
maintainable.

Possible initial stack:

  Component                      Technology
  ------------------------------ --------------------------------------------
  Frontend                       React + TypeScript
  Desktop packaging (optional)   Tauri
  Backend                        Python + FastAPI
  Persistence                    PostgreSQL
  Contract parsing               OpenAPI-aware parser and validator
  Schemas                        JSON Schema
  Code generation                Template-based and/or AST-aware generators
  Python API target              FastAPI + Pydantic
  MCP target                     Official Python MCP SDK
  Async jobs                     Worker process and queue
  Observability                  OpenTelemetry
  Authentication                 OIDC-compatible identity provider
  Packaging                      Docker

Keep the product's internal architecture separate from the architecture
it generates. The generator should be a versioned subsystem with
explicit input models, validation, templates, and output verification.

## 12. Commercial model

Indicative pricing hypotheses to validate with users:

  Plan           Indicative price Target
  ------------ ------------------ ------------------------------------
  Community                  Free Individual developers
  Pro                   €19/month Independent engineers
  Team             €39/user/month Engineering teams
  Enterprise               Custom Regulated and larger organizations

Potential paid capabilities: - Shared workspaces. - Advanced
environments. - Team collections. - Git and CI integrations. -
Governance policies. - Private registries. - SSO and advanced RBAC. -
Self-hosted enterprise deployment.

Pricing should be validated through customer interviews and
willingness-to-pay tests before implementation.

## 13. Competitive positioning

AI API Studio should complement, not attempt to replace, every tool in
the LLMOps ecosystem.

  -----------------------------------------------------------------------
  Product category        Typical focus           AI API Studio's
                                                  intended role
  ----------------------- ----------------------- -----------------------
  API clients             Send and inspect        AI-aware API design and
                          requests                testing

  LLM observability       Traces and production   Contract-centric
                          monitoring              development and
                                                  interactive debugging

  Prompt management       Prompt versions and     Prompt/tool definitions
                          experiments             within service
                                                  contracts

  AI gateways             Routing, policies, and  Design-time contracts
                          provider access         and generated
                                                  implementations

  Code generators         Generate server/client  Contract-first
                          code                    generation with
                                                  Hexagonal Architecture

  Developer portals       Discover internal       Registry for APIs,
                          services                agents, and MCP servers
  -----------------------------------------------------------------------

The differentiation is the combination of: - Contract-first design. -
AI-native resource modeling. - MCP support. - Interactive testing. -
Hexagonal code generation. - Contract governance and service discovery.

## 14. Product success metrics

Measure product value through: - Time from API idea to validated
contract. - Time from contract to runnable service. - Percentage of
generated projects passing quality gates. - Contract test adoption. -
Number of APIs, agents, and MCP servers managed. - Weekly active
developers. - Requests and test runs per workspace. - Percentage of
users who return to edit or test contracts. - Conversion from Community
to paid plans. - Enterprise adoption and self-hosted deployments.

## 15. Key product decisions and risks

### Decisions to make before implementation

1.  Whether the first release is desktop, web, or local-first web.
2.  Exact OpenAPI versions supported by the editor and generator.
3.  Which MCP specification revisions and transports are supported.
4.  Whether agent definitions are initially framework-neutral or target
    one runtime.
5.  Whether generated projects include only interfaces or optional
    reference adapters.
6.  How generator-owned files are separated from developer-owned code.
7.  Whether the registry is local to a workspace or centrally hosted.
8.  Which features are available offline and in self-hosted deployments.

### Risks and mitigations

  -----------------------------------------------------------------------
  Risk                                Mitigation
  ----------------------------------- -----------------------------------
  Scope becomes too broad             Ship HTTP contract design and
                                      FastAPI generation first

  Standards evolve                    Version parsers, validators, and
                                      generators independently

  Lossy imports                       Report unsupported semantics and
                                      preserve source metadata

  Generated code becomes hard to      Enforce Hexagonal Architecture and
  maintain                            quality gates

  Regeneration overwrites custom      Separate ownership and require diff
  logic                               review

  AI features become generic wrappers Make contracts, testing, and
                                      generation the core value

  Enterprise security expectations    Design secrets, RBAC, audit, and
  are high                            self-hosting deliberately
  -----------------------------------------------------------------------

## 16. Product definition

**AI API Studio is a contract-first development environment for
designing, validating, testing, documenting, and generating APIs, AI
agents, and MCP servers.**

Its defining principle is:

> Define the contract once. Generate consistent implementations, tests,
> mocks, and documentation from it.

The generated Python applications must follow Hexagonal Architecture
(Ports and Adapters), keeping domain and application logic independent
from FastAPI, MCP transports, model providers, databases, and other
infrastructure.

**Tagline:** Design. Contract. Generate. Test.
