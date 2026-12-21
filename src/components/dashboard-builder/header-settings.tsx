import { useEffect, useState } from 'react';
import type { DashboardHeader } from '#/domain/schema';
import { Button } from '#/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '#/components/ui/field';
import { Input } from '#/components/ui/input';
import { DarkImageField, defaultAlt, ImageAssetPicker } from './image-asset-picker';

/**
 * The logo and tagline shown above every page of the dashboard. Text fields save on blur, like the
 * image widget's, so an unfinished entry never rides along with a logo change.
 */
export function HeaderSettings({
  dashboardId,
  header,
  onChange,
}: {
  dashboardId: string;
  header: DashboardHeader | undefined;
  onChange: (header: DashboardHeader | undefined) => void;
}) {
  const logo = header?.logo;
  const [alt, setAlt] = useState(logo?.alt ?? '');
  const [tagline, setTagline] = useState(header?.tagline ?? '');
  useEffect(() => setAlt(logo?.alt ?? ''), [logo?.alt]);
  useEffect(() => setTagline(header?.tagline ?? ''), [header?.tagline]);
  // An empty header is stored as none, so viewers get no empty strip.
  const update = (next: DashboardHeader) => onChange(next.logo || next.tagline ? next : undefined);
  return (
    <section aria-label="Report header" className="grid items-start gap-6 @3xl:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-4">
        <Field>
          <div className="flex items-center justify-between gap-2">
            <FieldLabel>Logo</FieldLabel>
            {logo ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => update({ ...header, logo: undefined })}
              >
                Remove
              </Button>
            ) : null}
          </div>
          <ImageAssetPicker
            label="Logo"
            dashboardId={dashboardId}
            selectedId={logo?.assetId}
            onSelect={(asset) =>
              update({
                ...header,
                logo: { ...logo, assetId: asset.id, alt: alt.trim() || defaultAlt(asset) },
              })
            }
          />
        </Field>
        {logo ? (
          <>
            <DarkImageField
              dashboardId={dashboardId}
              selectedId={logo.darkAssetId}
              onChange={(darkAssetId) =>
                update({ ...header, logo: { ...logo, darkAssetId, alt: alt.trim() || logo.alt } })
              }
            />
            <Field>
              <FieldLabel htmlFor="header-logo-alt">Logo alt text</FieldLabel>
              <Input
                id="header-logo-alt"
                value={alt}
                onChange={(event) => setAlt(event.target.value)}
                onBlur={() => {
                  const next = alt.trim();
                  if (!next) setAlt(logo.alt);
                  else if (next !== logo.alt) update({ ...header, logo: { ...logo, alt: next } });
                }}
              />
            </Field>
          </>
        ) : null}
      </div>
      <Field>
        <FieldLabel htmlFor="header-tagline">Tagline</FieldLabel>
        <Input
          id="header-tagline"
          placeholder="Optional"
          maxLength={200}
          value={tagline}
          onChange={(event) => setTagline(event.target.value)}
          onBlur={() => {
            const next = tagline.trim() || undefined;
            setTagline(next ?? '');
            if (next !== header?.tagline) update({ ...header, tagline: next });
          }}
        />
        <FieldDescription>Right-aligned beside the logo on every page.</FieldDescription>
      </Field>
    </section>
  );
}
