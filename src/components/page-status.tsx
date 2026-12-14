/** Full-page loading / error / empty message shared by the data pages. */
export function PageStatus({ children, error = false }: { children: React.ReactNode; error?: boolean }) {
  return (
    <div className={`p-10 text-center ${error ? "text-destructive" : "text-muted-foreground"}`}>{children}</div>
  );
}
