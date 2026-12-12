import assert from 'node:assert/strict';
import test from 'node:test';
import vehiclePolicy from '../../vehicle-policy.js';
import { startSimulation, type SimulationInput } from '../simulation/vehicle-financing.js';

const { units } = vehiclePolicy;

const snapshot: SimulationInput = {
    request: 'VEH-9', company: 'QA Company', employee: '#5', agreement: 'QA Agreement',
    version: 1, deposit: 'QA-182-DEPOSIT-1000', available: '1000', approved: '1000',
    installments: '1000', months: 1, registrationFee: '300', investorShare: '100',
    date: '2026-12-12', bankLabel: 'QA bank reference'
};

test('isolated vehicle simulation reconciles every posting and leaves the payout prepared', () => {
    const simulation = startSimulation(snapshot);
    assert.equal(simulation.report().balances.available, '1000.000');
    assert.equal(simulation.advance('disburse').after.available, '0.000');
    assert.equal(simulation.advance('receive', '#5').after.custody, '1000.000');
    assert.equal(simulation.report().registrationTask?.employee, '#5');
    simulation.advance('register', '#5');
    assert.equal(simulation.advance('settle').after.custody, '0.000');
    assert.equal(simulation.advance('invoice').after.outstanding, '1300.000');
    assert.equal(simulation.advance('collect').after.outstanding, '0.000');
    const before = simulation.report().journals;
    simulation.advance('prepare-payout');
    const report = simulation.report();
    assert.deepEqual(report.journals, before);
    assert.deepEqual(report.invoices.map(row => row.amount), ['300.000', '1000.000']);
    assert.equal(report.payout?.amount, '1100.000');
    assert.equal(report.payout?.status, 'Prepared');
    assert.equal(report.investorStatement.transferred, '0.000');
    for (const journal of report.journals) {
        const net = journal.lines.reduce((n, line) => n + units(line.debit) - units(line.credit), 0n);
        assert.equal(net, 0n, journal.id);
    }
    const trialBalance = Object.values(report.balances.accounts).reduce((sum, amount) =>
        sum + (amount.startsWith('-') ? -units(amount.slice(1)) : units(amount)), 0n);
    assert.equal(trialBalance, 0n);
});

test('out-of-order steps and the wrong receiver cannot mutate the book; retries do not post twice', () => {
    const simulation = startSimulation(snapshot);
    assert.throws(() => simulation.advance('invoice'), /out of order/);
    const disbursed = simulation.advance('disburse');
    assert.throws(() => simulation.advance('receive', '#7'), /assigned simulation employee/);
    assert.deepEqual(simulation.advance('disburse'), disbursed);
    assert.equal(simulation.report().journals.length, 1);
    assert.equal(simulation.report().history.length, 1);
});

test('a second simulation and the source snapshot are unaffected by changes in the first', () => {
    const input = { ...snapshot };
    const control = startSimulation(input);
    const simulation = startSimulation(input);
    const baseline = control.report();
    simulation.advance('disburse');
    const returned = simulation.report();
    returned.history.length = 0;
    returned.journals.length = 0;
    assert.equal(simulation.report().journals.length, 1);
    assert.deepEqual(control.report(), baseline);
    assert.deepEqual(input, snapshot);
    assert.throws(() => startSimulation({ ...snapshot, available: '999.999' }), /Invalid simulation/);
});
