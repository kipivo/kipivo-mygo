import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import {
  Badge,
  EmptyState,
  KipivoIcon,
  LoadingForm,
  LoadingRows,
  LoadingSpinnerRow,
  Skeleton,
  Spinner,
  StatusBanner,
} from "./index.js";

test("StatusBanner uses alert role for errors and status role for non-error tones", () => {
  const errorHtml = renderToStaticMarkup(
    <StatusBanner tone="error">Something went wrong</StatusBanner>,
  );
  expect(errorHtml).toContain('role="alert"');
  expect(errorHtml).toContain("Something went wrong");

  const okHtml = renderToStaticMarkup(<StatusBanner tone="success">Saved</StatusBanner>);
  expect(okHtml).toContain('role="status"');
  expect(okHtml).toContain("Saved");
});

test("Loading helpers render accessible busy regions with skeletons and spinners", () => {
  const rowsHtml = renderToStaticMarkup(<LoadingRows label="Loading sessions" rows={2} />);
  expect(rowsHtml).toContain('role="status"');
  expect(rowsHtml).toContain('aria-busy="true"');
  expect(rowsHtml).toContain('aria-label="Loading sessions"');
  expect(rowsHtml).toContain('data-slot="skeleton"');

  const formHtml = renderToStaticMarkup(<LoadingForm label="Loading preferences" fields={2} />);
  expect(formHtml).toContain('aria-label="Loading preferences"');

  const spinnerRowHtml = renderToStaticMarkup(<LoadingSpinnerRow label="Checking code" />);
  expect(spinnerRowHtml).toContain('data-slot="spinner"');
  expect(spinnerRowHtml).toContain("Checking code");
});

test("re-exported Voidmix primitives render cleanly", () => {
  const html = renderToStaticMarkup(
    <div>
      <KipivoIcon size={24} />
      <Spinner size={14} label="Working" />
      <Skeleton width={40} height={12} />
      <Badge tone="success" dot>
        Verified
      </Badge>
      <EmptyState bare title="Nothing here" text="Connect a device to begin." />
    </div>,
  );
  expect(html).toContain('data-slot="spinner"');
  expect(html).toContain('data-slot="badge"');
  expect(html).toContain('data-slot="empty-state"');
  expect(html).toContain("Verified");
  expect(html).toContain("Nothing here");
});
