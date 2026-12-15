// spec: MCP_INTEGRATION §4.2, §4.4 (Client approval & destructive action confirmation modals)
import { createButton } from '../components/controls';
import { openModal } from '../components/overlays';
import { type I18n } from '../i18n/index';

export type ApprovalDecision = 'deny' | 'allow-session' | 'allow-always';

export interface McpApprovalRequest {
  clientName: string;
  clientVersion?: string;
  toolName: string;
  permissionLevel: 'read' | 'edit' | 'full';
}

export function promptMcpClientApproval(
  req: McpApprovalRequest,
  i18n: I18n,
  timeoutMs = 60_000,
): Promise<ApprovalDecision> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (decision: ApprovalDecision): void => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      modal.close();
      resolve(decision);
    };

    const body = document.createElement('div');
    body.className = 'tx-col';

    const p1 = document.createElement('p');
    p1.textContent = i18n.t('mcp.approvalBody', {
      client: req.clientVersion ? `${req.clientName} (${req.clientVersion})` : req.clientName,
      permission: req.permissionLevel,
    });

    const p2 = document.createElement('p');
    p2.className = 'tx-caption';
    p2.textContent = i18n.t('mcp.approvalMeta', { tool: req.toolName, permission: req.permissionLevel });

    body.append(p1, p2);

    const footer = document.createElement('div');
    const denyBtn = createButton({ label: i18n.t('common.deny'), variant: 'ghost', onClick: () => finish('deny') });
    const sessionBtn = createButton({
      label: i18n.t('common.allowOnce'),
      variant: 'secondary',
      onClick: () => finish('allow-session'),
    });
    const alwaysBtn = createButton({
      label: i18n.t('common.allow'),
      variant: 'primary',
      onClick: () => finish('allow-always'),
    });
    footer.append(denyBtn.el, sessionBtn.el, alwaysBtn.el);

    const modal = openModal({
      title: i18n.t('mcp.approvalTitle'),
      body,
      footer,
      onClose: () => finish('deny'),
    });

    const timer = window.setTimeout(() => finish('deny'), timeoutMs);
  });
}

export function promptMcpDestructiveConfirm(
  opts: { clientName: string; toolName: string; summary: string },
  i18n: I18n,
  timeoutMs = 60_000,
): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      modal.close();
      resolve(ok);
    };

    const body = document.createElement('div');
    body.className = 'tx-col';
    const p = document.createElement('p');
    p.textContent = `${opts.clientName} → ${opts.toolName}: ${opts.summary}`;
    body.appendChild(p);

    const footer = document.createElement('div');
    footer.append(
      createButton({ label: i18n.t('common.cancel'), variant: 'ghost', onClick: () => finish(false) }).el,
      createButton({ label: i18n.t('common.confirm'), variant: 'danger', onClick: () => finish(true) }).el,
    );

    const modal = openModal({
      title: i18n.t('mcp.destructiveTitle'),
      body,
      footer,
      onClose: () => finish(false),
    });

    const timer = window.setTimeout(() => finish(false), timeoutMs);
  });
}
