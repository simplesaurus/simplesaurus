// Software engineering words: see word-packs.ts for how `words` and
// `allows` are read. Besides the vocabulary, code names turn up in prose:
// camelCase and snake_case identifiers, and lower-case names with digits
// (utf8, sha256, base64, k8s), which aren't misspellings.
import type { PackData } from "../word-packs";

const pack: PackData = {
  words: `
    refactor+v refactorings refactorer codebase+s monorepo+s polyrepo+s repo+s subrepo+s submodule+s subtree+s
    changelog+s changeset+s commit+s commits committer+s rebase+v rebaseable squash+v cherry-pick+v
    upstream+s downstream+s backport+v forwardport+v hotfix+v bugfix+v bugfixes prerelease+s
    semver versioning unversioned deprecate+v deprecation+s undeprecate+v
    lockfile+s dotfile+s makefile+s dockerfile+s jenkinsfile+s readme+s gitignore
    namespace+v namespaced subclass+v superclass+s subtype+s supertype+s subtyping typeclass+s typecheck+v
    typechecker+s typecast+v typedef+s enum+s enums struct+s structs tuple+s
    getter+s setter+s accessor+s mutator+s constructor+s destructor+s initializer+s finalizer+s deinitialize+v
    iterator+s iterable+s enumerable+s callable+s awaitable+s serializable deserializable
    serialize+v serializer+s deserialize+v deserializer+s deserialization marshal+v unmarshal+v unmarshalled
    unmarshaled encode+v decoder+s encoder+s
    async asynchronous asynchronously sync synchronous synchronously await+v awaited coroutine+s goroutine+s
    multithreaded multithreading multiprocess multiprocessing mutex+s mutexes semaphore+s spinlock+s
    deadlock+s livelock+s threadpool+s nonblocking idempotent idempotency reentrant reentrancy
    memoize+v memoization debounce+v throttle+v backoff+s backpressure
    polymorphism polymorphic monomorphic monomorphize+v monomorphization generics
    inline+v inlining inlined uninline unrolled unroll+v vectorize+v vectorization autovectorization
    compile+v compiler+s transpile+v transpiler+s precompile+v recompile+v decompile+v decompiler+s
    interpreter+s bytecode+s jit lexer+s tokenizer+s tokenize+v parser+s unparse+v linter+s lint+v prettier
    minify+v minified minifier+s uglify uglified bundler+s polyfill+s shim+s treeshake treeshaking tree-shaking
    toolchain+s buildchain+s runtime+s middleware+s firmware frontend+s backend+s fullstack full-stack
    microservice+s monolith+s monolithic serverless webhook+s websocket+s endpoint+s api apis sdk sdks cli clis
    gui guis tui url urls uri uris http https json yaml toml xml csv tsv graphql grpc protobuf protobufs
    restful rpc rpcs oauth openid saml jwt jwts csrf xss cors ssl tls ssh sftp ftp dns cdn cdns
    hostname+s localhost subdomain+s ipv4 ipv6 tcp udp quic
    kubernetes k8s kubectl kubelet helm docker dockerize+v dockerized containerize+v containerization
    podman containerd orchestrator+s ingress egress sidecar+s daemonset+s statefulset+s
    devops sre sres gitops mlops devsecops ci cd cicd pipeline+s
    terraform ansible pulumi cloudformation nginx apache haproxy envoy istio linkerd
    postgres postgresql mysql mariadb sqlite mongodb redis memcached cassandra dynamodb elasticsearch opensearch
    kafka rabbitmq zookeeper etcd consul vault
    upsert+v upserts nosql sql sharding shard+v replica+s replicate+v failover+s failback
    denormalize+v denormalization normalize+v normalization
    hashmap+s hashtable+s hashset+s btree+s trie+s deque+s dequeue+v enqueue+v heapify
    bitmask+s bitmap+s bitwise bitfield+s bitset+s bitstream+s bytestream+s
    stdin stdout stderr argv argc env envs config+s configs dotenv
    signup+s login+s logout+s sign-in passwordless
    frontend backend dataflow dataflows workflow+s
    linux unix posix macos ios ubuntu debian fedora centos alpine
    javascript typescript python golang rust rustacean+s kotlin swift scala haskell clojure elixir erlang ocaml
    ruby php perl lua julia fortran cobol webassembly wasm
    nodejs npm npx yarn pnpm deno bun pip pipx conda virtualenv venv poetry cargo rustup rustc clippy gcc clang llvm
    msvc cmake ninja bazel gradle maven sbt
    react reactjs vue vuejs svelte sveltekit angular nextjs nuxt jquery redux tailwind webpack vite esbuild rollup
    babel eslint jest vitest mocha cypress playwright selenium pytest junit
    django flask fastapi rails laravel spring express nestjs
    github gitlab bitbucket jira confluence
    vscode vim neovim emacs intellij
    regex regexes regexp+s glob+v globbing wildcard+s
    nullable nullability non-null falsy truthy undefined nan
    boolean+s int ints uint float+s double+s char+s varchar+s bool bools str strs
    stacktrace+s backtrace+s traceback+s segfault+s coredump+s
    debugger+s debuggable breakpoint+s watchpoint+s profiler+s flamegraph+s
    unittest+s testcase+s testbed+s testsuite+s mock+v mocker stub+v fixture+s flaky flakiness
    dogfood+v dogfooding greenfield brownfield
    hackathon+s standup+s retro+s retrospective+s kanban scrum sprint+s backlog+s roadmap+s
    onboarding offboarding
    autoscale+v autoscaler+s autoscaling loadbalancer+s rollout+s rollback+s canary canaries
    observability telemetry tracing traceability
    uptime downtime latency latencies throughput
    caching cacheable uncacheable precache+v
    preprocess+v preprocessor+s postprocess+v postprocessing
    subprocess+s subcommand+s subshell+s
    plaintext ciphertext+s keypair+s keystore+s keychain+s passphrase+s
    unicode utf utf8 utf-8 ascii base64 sha1 sha256 sha512 md5 hmac aes rsa ecdsa ed25519
    lowercase uppercase lowercased uppercased camelcase snakecase kebabcase
    whitespace+s newline+s linebreak+s tabstop+s codepoint+s
    filesystem+s filename+s filepath+s pathname+s dirname basename symlink+v hardlink+s inode+s
    readonly read-only writable
    roundtrip+s runtime+s compile-time
    viewport+s responsive accessibility a11y i18n l10n
    packfile+s antipattern+s gitmodules gitweb fsck svn zlib backpointer+s interservice typestate+s bindgen rustfmt usize isize signedness println stdlib impl impls dyn mut repr extern
  `,
  allows: [
    // camelCase and PascalCase-with-a-lower-start: getElementById, useEffect.
    (text, start, end) => /^\p{Ll}+(?:\p{Lu}[\p{Ll}\p{N}]*)+$/u.test(text.slice(start, end)),
    // snake_case and names with digits: max_retries, utf8, sha256, x86, k8s.
    (text, start, end) => {
      const w = text.slice(start, end);
      return /^[\p{L}\p{N}]+(?:_[\p{L}\p{N}]+)+$/u.test(w) || /^\p{Ll}+\d[\p{Ll}\p{N}]*$/u.test(w);
    },
  ],
};

export default pack;
