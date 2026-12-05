import type { WorkflowDraft, WorkflowStep } from './workflowTypes';

export interface WorkflowTemplate extends WorkflowDraft {
  id: string;
  summary: string;
}

function step(
  id: string,
  title: string,
  instruction: string,
  expectedResult: string,
): WorkflowStep {
  return { id, title, instruction, expectedResult };
}

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    id: 'review-dashboard',
    title: 'Review a dashboard',
    summary: 'Check a page and confirm its key status without changing data.',
    goal: 'Open the dashboard I name, check the requested status and reporting period, and summarize what is visible.',
    platform: 'browser',
    successCriteria: 'The intended dashboard and reporting period are visible, and the requested status is summarized. Stop if the page or period is ambiguous.',
    steps: [
      step(
        'dashboard-open',
        'Open the named app',
        'Open the website I specify. If it requires a login, use only the account linked to this workflow after I approve the credential entry.',
        'The requested website is open and the expected account is visible.',
      ),
      step(
        'dashboard-period',
        'Check the requested view',
        'Navigate to the dashboard and reporting period I named. Do not change settings or submit anything.',
        'The dashboard name and reporting period match the workflow request.',
      ),
      step(
        'dashboard-status',
        'Verify and summarize',
        'Check the requested status on screen and summarize only what is visible. Stop if the value cannot be confirmed.',
        'The requested status is visible and accurately summarized.',
      ),
    ],
  },
  {
    id: 'prepare-form',
    title: 'Prepare a recurring form',
    summary: 'Fill specified fields, review them, and pause before submission.',
    goal: 'Open the form I name, enter only the values I provide, verify them, and stop before submitting.',
    platform: 'browser',
    successCriteria: 'Every requested field is visible and matches the supplied value. Do not submit the form.',
    steps: [
      step(
        'form-open',
        'Open the named form',
        'Navigate to the website and form I specify. Use a linked vault account only after I approve each credential field.',
        'The intended form is open.',
      ),
      step(
        'form-fill',
        'Enter the supplied values',
        'Fill only the fields and values I explicitly specified. Do not guess or invent missing information.',
        'Each requested field contains the value I provided.',
      ),
      step(
        'form-review',
        'Review and stop',
        'Check the visible entries against my instructions. Do not submit; leave the form ready for my review.',
        'The entries match the instructions and the form remains unsubmitted.',
      ),
    ],
  },
  {
    id: 'update-record',
    title: 'Update a record',
    summary: 'Find one record, verify its identity, and ask before saving changes.',
    goal: 'Find the record I identify, make only the change I specify, verify it, and wait for approval before saving.',
    platform: 'browser',
    successCriteria: 'The correct record and proposed change are visible. Do not save until I approve the external change.',
    steps: [
      step(
        'record-open',
        'Open the named app',
        'Open the website I specify. If sign-in is required, use only the linked account after I approve each credential entry.',
        'The requested website is open and the expected account is visible.',
      ),
      step(
        'record-identify',
        'Find and verify the record',
        'Locate the specific record using the identifying details I provided. Stop if more than one record could match.',
        'One intended record is identified and its visible details match my request.',
      ),
      step(
        'record-edit',
        'Prepare the requested change',
        'Make only the change I specified, review the proposed value, and request my approval before saving.',
        'The requested value is visible and the record has not been saved without approval.',
      ),
    ],
  },
];
