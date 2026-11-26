import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider, createBrowserRouter } from "react-router";
import { App } from "./App";
import { ToastProvider } from "./components/Toast";
import "./styles.css";
import { installPreloadReload } from "./lib/reload";
import { restoreTheme } from "./lib/theme";

restoreTheme();
// Interface d'avant une mise à jour (fichier de page disparu) : un rechargement unique, sans boucle.
installPreloadReload();

const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });

// Routeur « données » : nécessaire pour bloquer une navigation quand une saisie n'est pas enregistrée (useBlocker).
const router = createBrowserRouter([{ path: "*", element: <ToastProvider><App /></ToastProvider> }]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
