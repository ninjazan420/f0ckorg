'use client';

interface PlanSelectorProps {
  selectedPlan: 'monthly' | 'quarterly' | 'halfyearly' | 'yearly';
  onSelectPlan: (plan: 'monthly' | 'quarterly' | 'halfyearly' | 'yearly') => void;
}

const plans = [
  { value: 'monthly' as const, label: 'Monthly', price: '$2.99/mo' },
  { value: 'quarterly' as const, label: '3 Months', price: '$7.99', savings: 'Save ~11%' },
  { value: 'halfyearly' as const, label: '6 Months', price: '$14.99', savings: 'Save ~17%' },
  { value: 'yearly' as const, label: 'Yearly', price: '$24.99', savings: 'Save ~31%' },
];

export default function PlanSelector({ selectedPlan, onSelectPlan }: PlanSelectorProps) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {plans.map((plan) => (
        <button
          key={plan.value}
          onClick={() => onSelectPlan(plan.value)}
          className={`relative px-4 py-3 rounded-xl text-sm font-semibold transition-all duration-200 ${
            selectedPlan === plan.value
              ? "bg-gradient-to-r from-purple-600 to-pink-600 text-white shadow-lg shadow-purple-500/25"
              : "bg-white/5 text-gray-400 hover:text-purple-400 hover:bg-white/10 border border-white/10"
          }`}
        >
          <span className="block">{plan.label}</span>
          <span className="block text-xs opacity-80 font-normal mt-0.5">{plan.price}</span>
          {plan.savings && (
            <span className="absolute -top-2 -right-1 text-[9px] bg-green-500 text-white px-1.5 py-0.5 rounded-full font-bold">
              {plan.savings}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
