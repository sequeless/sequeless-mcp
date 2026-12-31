// jsonld 8 ships no types, and the package takes no dependency for them. This declares what is used.
declare module 'jsonld' {
  const jsonld: {
    expand(
      input: object,
      options: {
        base: string;
        processingMode: 'json-ld-1.1';
        documentLoader: (
          url: string,
          options?: unknown,
        ) => Promise<{ documentUrl: string; document: unknown; contextUrl?: string | null }>;
      },
    ): Promise<{ readonly [key: string]: unknown }[]>;
    documentLoader: unknown;
  };
  export default jsonld;
}
