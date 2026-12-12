import { startSimulation } from './vehicle-financing.js';

// Last verified values transcribed from the trial UI. This is not a live data import.
const simulation = startSimulation({
    request: 'VEH-9', company: 'علي بولحية للنقل', employee: '#5',
    agreement: 'INV-3F2F3BF7', version: 1, deposit: 'QA-182-DEPOSIT-1000',
    available: '1000', approved: '1000', installments: '1000', months: 1,
    registrationFee: '300', investorShare: '100', date: '2026-12-12',
    bankLabel: 'حساب استثمار اصطناعي — اختبار 182'
});
simulation.advance('disburse');
simulation.advance('receive', '#5');
simulation.advance('register', '#5');
simulation.advance('settle');
simulation.advance('invoice');
simulation.advance('collect');
simulation.advance('prepare-payout');
console.log(JSON.stringify(simulation.report(), null, 2));
