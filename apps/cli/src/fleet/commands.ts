/**
 * Offline fleet subcommands: doctor / tick / add / decide.
 * Kept out of index.ts so the agent loop file stays under the line-length ratchet.
 */
import { EXIT } from '../cli.ts';
import { fleetSeeded, loadFleetConfig } from './home.ts';
import { doctorReport, formatDoctor } from './doctor.ts';
import { fleetTick, medicOnce } from './tick.ts';
import { addTask, decideLocal } from './tasks.ts';

export async function runFleetCommand(
  command: 'doctor' | 'tick' | 'add' | 'decide',
  opts: { json: boolean; rest: string[] },
): Promise<never> {
  if (command === 'doctor') {
    const report = doctorReport();
    console.log(opts.json ? JSON.stringify(report, null, 2) : formatDoctor(report));
    process.exit(report.ok ? EXIT.OK : EXIT.CONFIG);
  }
  if (!fleetSeeded()) {
    console.error('Fleet not seeded — run `agents fleet-init` first.');
    process.exit(EXIT.CONFIG);
  }
  if (command === 'tick') {
    const medic = medicOnce();
    const tick = await fleetTick({
      cfg: loadFleetConfig(),
      dispatch: () => false,
    });
    const out = { medic, tick };
    console.log(
      opts.json
        ? JSON.stringify(out, null, 2)
        : [
            medic.detail,
            `tick ran: ${tick.ran.join(', ') || '(none)'}`,
            `tick skipped: ${tick.skipped.join(', ') || '(none)'}`,
            `tick proposed: ${tick.proposed.join(', ') || '(none)'}`,
            `tick opened: ${tick.opened.join(', ') || '(none)'}`,
            tick.batch ? `tick batch: ${tick.batch}` : null,
            tick.shadow.length ? `tick shadow: ${tick.shadow.join(', ')} (${tick.judgeSource})` : null,
            tick.graduation ? `tick graduation: ${tick.graduation}` : null,
            tick.dispatched.length ? `tick dispatched: ${tick.dispatched.join(', ')}` : null,
            tick.dispatchSkipped.length ? `tick dispatch-skipped: ${tick.dispatchSkipped.join(', ')}` : null,
          ]
            .filter(Boolean)
            .join('\n'),
    );
    process.exit(medic.ok ? EXIT.OK : EXIT.ERROR);
  }
  if (command === 'add') {
    const title = opts.rest.join(' ').trim();
    if (!title) {
      console.error('usage: agents add <title…>');
      process.exit(EXIT.CONFIG);
    }
    try {
      const created = addTask(title);
      console.log(opts.json ? JSON.stringify(created, null, 2) : `Created ${created.id} at ${created.path}`);
      process.exit(EXIT.OK);
    } catch (e) {
      console.error(e instanceof Error ? e.message : String(e));
      process.exit(EXIT.ERROR);
    }
  }
  // decide
  const [ref, ...answerParts] = opts.rest;
  const answer = answerParts.join(' ').trim();
  if (!ref || !answer) {
    console.error('usage: agents decide <ref> <answer>');
    process.exit(EXIT.CONFIG);
  }
  try {
    const closed = decideLocal(ref, answer);
    if (opts.json) {
      console.log(JSON.stringify(closed, null, 2));
    } else {
      let line = `Decided ${closed.ref} → ${closed.answer}`;
      if (closed.approved?.length) line += ` (approved ${closed.approved.join(', ')})`;
      if (closed.rejected?.length) line += ` (rejected ${closed.rejected.join(', ')})`;
      if (closed.graduatedTo) line += `\nGraduated autonomy → ${closed.graduatedTo}`;
      if (closed.spool) line += `\nSpooled wire answer for running daemon: ${closed.spool}`;
      console.log(line);
    }
    process.exit(EXIT.OK);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(EXIT.ERROR);
  }
}
