export function StartupError({ message }: { message: string }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center px-6 py-16">
      <p className="font-serif text-sm tracking-[0.18em] text-primary uppercase">XENIUM Platform</p>
      <h1 className="mt-3 font-serif text-3xl text-foreground">The desk cannot open its records.</h1>
      <p className="mt-4 text-base leading-7 text-muted-foreground">{message}</p>
    </main>
  );
}
