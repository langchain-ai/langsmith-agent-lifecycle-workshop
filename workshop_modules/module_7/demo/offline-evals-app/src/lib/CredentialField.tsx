// Input for a credential the user types for one endpoint. The value stays in
// this tab's memory (see credentials.ts) and is never saved.
import { useState } from 'react';
import { Input } from '@langchain/macaw-components/Input';
import { getCredential, setCredential } from './credentials';
import { Field } from './ui';
import type { Endpoint } from './types';

export function CredentialField({ ep, onChange }: { ep: Endpoint; onChange?: (has: boolean) => void }) {
  const [value, setValue] = useState(() => getCredential(ep.id));
  return (
    <Field
      label="Your team's credential"
      hint={
        ep.auth.type === 'oauth'
          ? 'Base64 of client_id:client_secret. Kept in this tab only, never saved, and gone when you reload.'
          : 'The bearer token. Kept in this tab only, never saved, and gone when you reload.'
      }
    >
      <Input
        type="password"
        value={value}
        onChange={(v) => {
          setValue(v);
          setCredential(ep.id, v);
          onChange?.(Boolean(v));
        }}
      />
    </Field>
  );
}
