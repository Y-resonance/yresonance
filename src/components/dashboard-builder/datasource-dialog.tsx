import { useApiQuery } from '#/api/query';
import { type DatasourceFieldRow, type DatasourceDescription } from '#/domain/datasource-fields';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '#/components/ui/dialog';
import { Button } from '#/components/ui/button';
import { PlusIcon } from 'lucide-react';
import {
  DatasourceFieldDialog,
  DatasourceFieldTable,
  useFieldDialog,
} from '#/components/datasource-fields';
import { type SourceDescription } from './shared';

/** The builder's "Edit fields" dialog: the datasource page's field table, scoped to a dashboard. */
export function DatasourceDialog({
  open,
  onOpenChange,
  dashboardId,
  source,
  onRefresh,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dashboardId: string;
  source: SourceDescription;
  onRefresh: () => Promise<void>;
}) {
  const fieldDialog = useFieldDialog();
  const admin = useApiQuery<{ isAdmin: boolean }>({ action: 'bootstrap' }, { enabled: open }).data
    ?.isAdmin;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{source.name} fields</DialogTitle>
          <DialogDescription>
            Changes apply to every dashboard that uses this source.
          </DialogDescription>
        </DialogHeader>
        <DatasourceFieldTable
          datasource={source}
          canEditMetrics={!!admin}
          onEdit={fieldDialog.edit}
          toolbarLabel="Field actions"
          toolbar={
            <Button variant="outline" size="sm" onClick={() => fieldDialog.edit()}>
              <PlusIcon data-icon="inline-start" /> Create calculated field
            </Button>
          }
        />
        <DatasourceFieldDialog
          dialog={fieldDialog}
          datasource={source}
          dashboardId={dashboardId}
          onSaved={onRefresh}
        />
      </DialogContent>
    </Dialog>
  );
}

export function calculatedFieldRow(
  field: DatasourceDescription['calculatedFields'][number],
): DatasourceFieldRow {
  return {
    ...field,
    key: `calculated:${field.id}`,
    origin: 'calculated',
    description: field.description ?? '',
    editable: true,
  };
}
