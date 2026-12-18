import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router-dom";
import { AppRoutes } from "./App.tsx";
import type { ClientLocation, DashboardData } from "./data/catalog-shared.ts";

export function render(
  url: string,
  data: DashboardData,
  location: ClientLocation,
  year: number,
) {
  return renderToString(
    <StaticRouter location={url}>
      <AppRoutes
        initialData={data}
        initialLocation={location}
        initialYear={year}
      />
    </StaticRouter>,
  );
}
