import vehiclePolicy from '../../vehicle-policy.js';
import { splitInvestorCollections } from '../src/investment-policy.js';

const { units, money, firstDue, schedule } = vehiclePolicy;
type Line = readonly [account: string, amount: bigint];
type Step = (typeof workflow)[number];
const workflow = ['disburse', 'receive', 'register', 'settle', 'invoice', 'collect', 'prepare-payout'] as const;

export interface SimulationInput {
    request: string;
    company: string;
    employee: string;
    agreement: string;
    version: number;
    deposit: string;
    available: string;
    approved: string;
    installments: string;
    months: number;
    registrationFee: string;
    investorShare: string;
    date: string;
    bankLabel: string;
}

/** An offline rehearsal book. No connector, database, or live application state is accepted. */
export function startSimulation(input: SimulationInput) {
    const scenario = Object.freeze({ ...input });
    const funding = units(scenario.approved);
    const opening = units(scenario.available);
    const fees = units(scenario.registrationFee);
    const share = units(scenario.investorShare);
    if (funding <= 0n || opening < funding || fees <= 0n || share > fees)
        throw Error('Invalid simulation funding or agreement fees');
    if (!Number.isInteger(scenario.version) || scenario.version < 1 ||
        ![scenario.request, scenario.company, scenario.employee, scenario.agreement,
            scenario.deposit, scenario.bankLabel].every(s => s.trim()))
        throw Error('A complete simulation snapshot is required');

    const plan = schedule(scenario.approved, scenario.installments, scenario.months, firstDue(scenario.date));
    const collection = splitInvestorCollections({
        funded: funding, scheduledInstallments: units(scenario.installments),
        collectedInstallments: units(scenario.installments), method: 'principal_first', yieldBps: 0
    });
    if (!collection.available) throw Error('Unsupported simulation collection allocation');

    const prefix = 'SIM-' + scenario.request;
    const accounts = new Map<string, bigint>([['simulated-cash', opening], ['investor-capital', -opening]]);
    const journals: Array<{ id: string; lines: Array<{ account: string; debit: string; credit: string }> }> = [];
    const history: Array<{ step: Step; id: string; before: ReturnType<typeof balances>; after: ReturnType<typeof balances> }> = [];
    let available = opening;
    let custody = 0n;
    let outstanding = 0n;
    let payout: { id: string; amount: string; status: 'Prepared'; month: string; company: string; bankLabel: string } | null = null;

    function balances() {
        return { available: money(available), custody: money(custody), outstanding: money(outstanding),
            accounts: Object.fromEntries(Array.from(accounts, ([account, amount]) => [account, money(amount)])) };
    }

    function post(step: Step, lines: Line[]) {
        if (lines.reduce((net, [, amount]) => net + amount, 0n) !== 0n) throw Error('Unbalanced simulation journal');
        journals.push({ id: prefix + '-J-' + step, lines: lines.map(([account, amount]) => {
            accounts.set(account, (accounts.get(account) ?? 0n) + amount);
            return { account, debit: money(amount > 0n ? amount : 0n), credit: money(amount < 0n ? -amount : 0n) };
        }) });
    }

    const actions: Record<Step, () => void> = {
        disburse() {
            available -= funding;
            post('disburse', [['cash-in-transit', funding], ['simulated-cash', -funding]]);
        },
        receive() {
            custody = funding;
            post('receive', [['employee-custody', funding], ['cash-in-transit', -funding]]);
        },
        register() {},
        settle() {
            custody = 0n;
            post('settle', [['vehicle-principal-receivable', funding], ['employee-custody', -funding]]);
        },
        invoice() {
            const surcharge = units(scenario.installments) - funding;
            outstanding = fees + units(scenario.installments);
            post('invoice', [['customer-receivable', outstanding], ['vehicle-principal-receivable', -funding],
                ['registration-revenue', -fees], ['financing-revenue', -surcharge]]);
        },
        collect() {
            post('collect', [['simulated-cash', outstanding], ['customer-receivable', -outstanding],
                ['investor-capital', collection.principal], ['investor-principal-payable', -collection.principal],
                ['investor-registration-expense', share], ['investor-returns-payable', -share]]);
            outstanding = 0n;
        },
        'prepare-payout'() {
            payout = { id: prefix + '-PAYOUT', amount: money(collection.principal + share),
                status: 'Prepared', month: plan[plan.length - 1].dueOn.slice(0, 7),
                company: scenario.company, bankLabel: scenario.bankLabel };
        }
    };

    function advance(step: Step, employee?: string) {
        if ((step === 'receive' || step === 'register') && employee !== scenario.employee)
            throw Error('The assigned simulation employee must perform this step');
        const previous = history.find(event => event.step === step);
        if (previous) return structuredClone(previous);
        if (workflow[history.length] !== step) throw Error('Simulation step is out of order');
        const before = balances();
        actions[step]();
        const event = { step, id: prefix + '-' + step, before, after: balances() };
        history.push(event);
        return structuredClone(event);
    }

    function report() {
        const completed = (step: Step) => history.some(event => event.step === step);
        return structuredClone({
            mode: 'Simulation', scenario, balances: balances(), history, journals,
            registrationTask: completed('receive') ? { id: prefix + '-TASK', employee: scenario.employee, completed: completed('register') } : null,
            vehicle: completed('register') ? { id: prefix + '-VEHICLE', plate: prefix + '-PLATE' } : null,
            invoices: completed('invoice') ? [
                { id: prefix + '-REG', amount: money(fees), dueOn: scenario.date },
                ...plan.map(row => ({ ...row, id: prefix + '-INST-' + row.installment }))
            ] : [],
            investorStatement: { openingReference: scenario.deposit, opening: money(opening),
                disbursed: money(completed('disburse') ? funding : 0n),
                principalDue: money(completed('collect') ? collection.principal : 0n),
                feeShareDue: money(completed('collect') ? share : 0n), transferred: '0.000' },
            payout
        });
    }

    return { advance, report };
}
