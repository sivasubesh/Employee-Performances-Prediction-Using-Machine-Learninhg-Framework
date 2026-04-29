// ── CRUD Role Dropdown (defined here for global access) ──
function updateCrudRoles() {
    const dept = document.getElementById('crud_dept')?.value || 'Engineering';
    const rs   = document.getElementById('crud_role');
    if (!rs) return;
    const roleMap = {
        "Engineering":      ["Software Engineer", "Senior Developer", "Tech Lead"],
        "Sales":            ["Sales Executive", "Sales Manager"],
        "HR":               ["HR Manager", "HR Executive"],
        "Finance":          ["Financial Analyst"],
        "Marketing":        ["Marketing Executive", "Marketing Manager"],
        "Customer Support": ["Support Executive", "Support Lead"]
    };
    const roles = roleMap[dept] || ["Software Engineer"];
    rs.innerHTML = '';
    roles.forEach(r => {
        const opt = document.createElement('option');
        opt.value = r; opt.text = r;
        rs.appendChild(opt);
    });
    rs.selectedIndex = 0;
}

function updateCrudPerfPreview() {
    const eng   = parseInt(document.getElementById('crud_eng')?.value) || 0;
    const el    = document.getElementById('crud-perf-preview');
    if (!el) return;
    const perf  = eng >= 75 ? '🟢 High' : eng >= 50 ? '🟡 Average' : '🔴 Low';
    el.textContent = 'Performance preview: ' + perf + ' (Score: ' + eng + ')';
    el.style.color  = eng >= 75 ? '#10b981' : eng >= 50 ? '#f59e0b' : '#ef4444';
}

// ── File Download Helper ──
function downloadFile(url, filename) {
    const a = document.createElement('a');
    a.href  = url;
    a.download = filename;
    a.target = '_self';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
}

let trendChartInst = null, riskChartInst = null, deptChartInst = null, bulkChartInst = null;
let empTrendChartInst = null;
let allEmployees = [], filteredEmployees = [], currentPage = 1;
const rowsPerPage = 50;
 
// ── Init ──
document.addEventListener('DOMContentLoaded', function() {
    loadCharts();
    loadAtRiskEmployees();
    resetBulkUploadUI();
});
window.addEventListener('pageshow', function() {
    resetBulkUploadUI();
});
 
// ═══════════════════════════════════════════════
//  NAVIGATION
// ═══════════════════════════════════════════════
function switchView(viewName, el) {
    document.querySelectorAll('.view-section').forEach(s => s.classList.remove('active'));
    document.querySelectorAll('.nav-link').forEach(n => n.classList.remove('active'));
    const section = document.getElementById('view-' + viewName);
    if (section) section.classList.add('active');
    if (el) el.classList.add('active');
 
    if (viewName === 'employees') { loadEmployees(); applyRoleUI(); }
    if (viewName === 'dashboard') loadCharts();
    if (viewName === 'actions')   { loadAtRiskEmployees(); loadAllTrainingRecs(); loadEmailSchedule(); }
    if (viewName === 'bulk') resetBulkUploadUI();
}
 
// ═══════════════════════════════════════════════
//  DASHBOARD CHARTS
// ═══════════════════════════════════════════════
async function loadCharts() {
    try {
        const dept  = (document.getElementById('trend-dept-filter') || {}).value || 'all';
        const stats = await fetch(`/api/dashboard/stats?dept=${encodeURIComponent(dept)}`).then(r => r.json());
        const hi = document.getElementById('val-high'), ri = document.getElementById('val-risk');
        const pi = document.getElementById('val-prod'), ai = document.getElementById('val-acc');
        const ti = document.getElementById('val-total');
        if(hi) hi.textContent = stats.high_performers.toLocaleString();
        if(ri) ri.textContent = stats.at_risk.toLocaleString();
        if(pi) pi.textContent = stats.productivity_score;
        if(ai) ai.textContent = stats.accuracy;
        if(ti) ti.textContent = stats.total_employees.toLocaleString();

        await loadTrendChart();
        await loadRiskChart();
        await loadDeptChart();
        await loadTopPerformers();
    } catch(e) { console.error('Charts failed:', e); }
}
 
async function loadTrendChart() {
    const range = (document.getElementById('trend-date-filter') || {}).value || '6m';
    const dept  = (document.getElementById('trend-dept-filter') || {}).value || 'all';
    const data  = await fetch(`/api/dashboard/trends?range=${range}&dept=${encodeURIComponent(dept)}`).then(r => r.json());
    const ctx   = document.getElementById('trendChart')?.getContext('2d'); if(!ctx)return;
    if(trendChartInst) trendChartInst.destroy();
    trendChartInst = new Chart(ctx, {
        type: 'bar',
        data: { labels: data.labels, datasets: [
            { label:'Predicted Score', data:data.predicted_score, type:'line', borderColor:'#4ade80', backgroundColor:'rgba(74,222,128,.1)', borderWidth:2, tension:0.4, pointRadius:4 },
            { label:'Actual Score',    data:data.actual_score,    backgroundColor:'#3b82f6', borderRadius:4, barPercentage:0.6 }
        ]},
        options: { responsive:true, maintainAspectRatio:false,
            scales:{ y:{beginAtZero:true,max:100,grid:{color:'rgba(255,255,255,.05)'},ticks:{color:'#94a3b8'}}, x:{grid:{display:false},ticks:{color:'#94a3b8'}} },
            plugins:{ legend:{labels:{color:'#cbd5e1'}} }}
    });
}
 
async function loadRiskChart() {
    const data = await fetch('/api/dashboard/risk_distribution').then(r => r.json());
    const ctx  = document.getElementById('riskChart')?.getContext('2d'); if(!ctx)return;
    if(riskChartInst) riskChartInst.destroy();
    riskChartInst = new Chart(ctx, {
        type:'doughnut',
        data:{ labels:Object.keys(data), datasets:[{data:Object.values(data),backgroundColor:['#ef4444','#f59e0b','#22c55e'],borderWidth:0}] },
        options:{ responsive:true, maintainAspectRatio:false, cutout:'65%', plugins:{legend:{position:'right',labels:{color:'#cbd5e1',boxWidth:12}}} }
    });
    const factors = await fetch('/api/dashboard/risk_factors').then(r=>r.json());
    const el = document.getElementById('risk-factors-list');
    if(el) el.innerHTML = `
        <div class="risk-factor-item"><div class="risk-dot" style="background:#ef4444"></div>Avg Absent Days: ${factors.avg_absenteeism}</div>
        <div class="risk-factor-item"><div class="risk-dot" style="background:#f59e0b"></div>Avg Missed Deadlines: ${factors.avg_deadlines}</div>
        <div class="risk-factor-item"><div class="risk-dot" style="background:#3b82f6"></div>Low Engagement Score: ${factors.avg_engagement}</div>`;
}
 
async function loadDeptChart() {
    const data = await fetch('/api/dashboard/department_performance').then(r=>r.json());
    const ctx  = document.getElementById('deptPerfChart')?.getContext('2d'); if(!ctx)return;
    if(deptChartInst) deptChartInst.destroy();
    deptChartInst = new Chart(ctx, {
        type:'bar',
        data:{ labels:Object.keys(data), datasets:[{label:'Avg Score',data:Object.values(data),backgroundColor:['#3b82f6','#ef4444','#10b981','#8b5cf6','#f59e0b','#06b6d4'],borderRadius:4}] },
        options:{ responsive:true, maintainAspectRatio:false,
            scales:{ y:{beginAtZero:true,max:100,grid:{color:'rgba(255,255,255,.05)'},ticks:{color:'#94a3b8'}}, x:{grid:{display:false},ticks:{color:'#94a3b8',font:{size:10}}} },
            plugins:{legend:{display:false}} }
    });
}
 
async function loadTopPerformers() {
    const dept = (document.getElementById('trend-dept-filter') || {}).value || 'all';
    const data = await fetch(`/api/dashboard/top_performers?dept=${encodeURIComponent(dept)}`).then(r=>r.json());
    const el   = document.getElementById('top-performers-list'); if(!el)return;
    el.innerHTML = data.map(p => {
        return `
        <div class="performer-item" onclick="viewEmployee('${p.id}')" style="cursor:pointer;padding:.5rem 0;border-bottom:1px solid rgba(255,255,255,.05);">
            <div style="flex:1;">
                <div class="text-white fw-bold small">${p.name || 'Employee '+p.id}</div>
                <div class="text-secondary" style="font-size:.72rem;">${p.role}${p.dept ? ' · '+p.dept : ''}</div>
            </div>
            <div style="font-weight:700;color:#ffffff;font-size:.88rem;">${p.score}/100</div>
        </div>`;
    }).join('');
}
 
function updateTrendFilter() { loadCharts(); }
 
// ═══════════════════════════════════════════════
//  AI PREDICTOR
// ═══════════════════════════════════════════════
const deptRoles = {
    "Engineering":["Software Engineer","Senior Developer","Tech Lead","DevOps Engineer","QA Engineer"],
    "Sales":["Sales Executive","Sales Manager","Business Dev Rep","Account Manager"],
    "HR":["HR Manager","Recruiter","HR Executive","Training Specialist"],
    "Marketing":["Marketing Analyst","Content Strategist","SEO Specialist","Brand Manager"],
    "Finance":["Financial Analyst","Accountant","Finance Manager","Auditor"],
    "Customer Support":["Support Executive","Support Lead","Customer Success Manager"]
};
function updateJobRoles() {
    const dept = document.getElementById('Department')?.value;
    const rs   = document.getElementById('Job_Role'); if(!rs||!dept)return;
    rs.innerHTML = (deptRoles[dept]||[]).map(r=>`<option>${r}</option>`).join('');
}
function toggleAdvanced() {
    const s=document.getElementById('adv-section'), i=document.getElementById('adv-icon'); if(!s)return;
    const open=s.style.display!=='none'; s.style.display=open?'none':'block';
    i.className=open?'bi bi-chevron-right':'bi bi-chevron-down';
    if (typeof clearPredictErrors === 'function' && open) clearPredictErrors();
}
function isAdvancedSectionOpen() {
    const section = document.getElementById('adv-section');
    return !!section && section.style.display !== 'none';
}
 
document.addEventListener('DOMContentLoaded', function() {
    const analyzeButton = document.getElementById('analyzeButton');
    if(analyzeButton) analyzeButton.addEventListener('click', runPredict);
    const predictForm = document.getElementById('predictForm');
    if(predictForm) predictForm.addEventListener('submit', function(e){ e.preventDefault(); });
    updateJobRoles();
});
 
// ═══════════════════════════════════════════════
//  FEATURE 4: TRAINING RECOMMENDATIONS
// ═══════════════════════════════════════════════
const predictFieldRules = {
    Age: { min: 18, max: 60, label: 'Age', integer: true },
    Monthly_Income: { min: 10000, label: 'Monthly Income', integer: true },
    Years_at_Company: { min: 0, max: 25, label: 'Tenure', integer: true },
    Engagement_Score: { min: 0, max: 100, label: 'Engagement Score' },
    Work_Hours: { min: 1, max: 12, label: 'Work Hours/Day' },
    Missed_Deadlines: { min: 0, max: 2, label: 'Missed Deadlines', integer: true },
    Certifications_Count: { min: 1, max: 10, label: 'Certifications Count', integer: true },
    Absent_Days: { min: 0, max: 10, label: 'Absent Days', integer: true },
    Training_Periods: { min: 1, max: 12, label: 'Training Periods', integer: true },
    Average_Project_Rating: { min: 1, max: 5, label: 'Avg Project Rating' }
};
const optionalPredictFields = new Set([
    'Work_Hours',
    'Missed_Deadlines',
    'Certifications_Count',
    'Absent_Days',
    'Training_Periods',
    'Average_Project_Rating'
]);

function getPredictFieldValue(fieldId) {
    const el = document.getElementById(fieldId);
    if (!el) return NaN;
    const value = el.value.trim();
    return value === '' ? NaN : Number(value);
}

function setPredictFieldError(fieldId, message = '') {
    const input = document.getElementById(fieldId);
    const error = document.getElementById(`${fieldId}_error`);
    if (input) input.classList.toggle('is-invalid', !!message);
    if (error) error.textContent = message;
}

function clearPredictErrors() {
    Object.keys(predictFieldRules).forEach(fieldId => setPredictFieldError(fieldId, ''));
    setPredictFieldError('Job_Satisfaction', '');
}

function validatePredictField(fieldId) {
    const rule = predictFieldRules[fieldId];
    const value = getPredictFieldValue(fieldId);
    if (Number.isNaN(value)) {
        if (optionalPredictFields.has(fieldId) && !isAdvancedSectionOpen()) {
            setPredictFieldError(fieldId, '');
            return true;
        }
        setPredictFieldError(fieldId, `${rule.label} is required`);
        return false;
    }
    if (rule.integer && !Number.isInteger(value)) {
        setPredictFieldError(fieldId, `${rule.label} must be a whole number`);
        return false;
    }
    if (value < rule.min || (rule.max !== undefined && value > rule.max)) {
        const message = rule.max !== undefined
            ? `${rule.label} must be between ${rule.min} and ${rule.max}`
            : `${rule.label} must be at least ${rule.min}`;
        setPredictFieldError(fieldId, message);
        return false;
    }
    setPredictFieldError(fieldId, '');
    return true;
}

function formatCurrency(amount) {
    return new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        maximumFractionDigits: 0
    }).format(Math.max(0, amount));
}

function validateJobSatisfaction() {
    const checked = document.querySelector('input[name="Job_Satisfaction"]:checked');
    const valid = !!checked;
    setPredictFieldError('Job_Satisfaction', valid ? '' : 'Job Satisfaction is required');
    return valid;
}

function calculatePerformanceScore(values) {
    const workingDays = Math.max(0, 30 - values.absentDays);
    const dailyIncome = values.income / 30;
    const adjustedIncome = dailyIncome * workingDays;
    const engagementPart = (values.engagement / 100) * 30;
    const satisfactionPart = (values.jobSatisfaction / 5) * 15;
    const ratingPart = (values.projectRating / 5) * 20;
    const workHoursPart = (Math.min(values.workHours, 10) / 10) * 10;
    const deadlinePart = ((2 - values.missedDeadlines) / 2) * 10;
    const certificationPart = (values.certifications / 10) * 5;
    const trainingPart = (values.trainingMonths / 12) * 5;
    const attendancePart = (workingDays / 30) * 5;
    const score = Math.max(0, Math.min(100, Math.round(
        engagementPart + satisfactionPart + ratingPart + workHoursPart + deadlinePart + certificationPart + trainingPart + attendancePart
    )));

    let classification = 'LOW';
    if (score >= 71) classification = 'HIGH';
    else if (score >= 41) classification = 'AVERAGE';

    return { score, classification, workingDays, dailyIncome, adjustedIncome };
}

function getPromotionRole(jobRole) {
    const roleMap = {
        'Software Engineer': 'Senior Software Engineer',
        'Senior Developer': 'Tech Lead',
        'Tech Lead': 'Engineering Manager',
        'Sales Executive': 'Sales Manager',
        'Sales Manager': 'Regional Sales Manager',
        'HR Executive': 'HR Manager',
        'HR Manager': 'Senior HR Manager',
        'Marketing Executive': 'Marketing Manager',
        'Marketing Manager': 'Senior Marketing Manager',
        'Financial Analyst': 'Senior Financial Analyst',
        'Support Executive': 'Support Lead',
        'Support Lead': 'Customer Success Manager'
    };
    return roleMap[jobRole] || `Senior ${jobRole}`;
}

function getSuggestedCourses(values) {
    const deptCourseMap = {
        Engineering: [
            { title: 'System Design Masterclass', meta: '20 hrs - Educative', tag: 'Advanced' },
            { title: 'AWS Solutions Architect', meta: '30 hrs - Coursera', tag: 'Advanced' },
            { title: 'Tech Leadership & Mentoring', meta: '18 hrs - LinkedIn', tag: 'Leadership' },
            { title: 'Advanced Algorithms', meta: '25 hrs - Coursera', tag: 'Advanced' }
        ],
        Sales: [
            { title: 'Strategic Account Growth', meta: '16 hrs - Coursera', tag: 'Advanced' },
            { title: 'Negotiation Mastery', meta: '12 hrs - Udemy', tag: 'Intermediate' },
            { title: 'Leadership & Mentoring', meta: '14 hrs - LinkedIn', tag: 'Leadership' },
            { title: 'Revenue Planning Workshop', meta: '10 hrs - Educative', tag: 'Advanced' }
        ],
        HR: [
            { title: 'Leadership & Mentoring', meta: '14 hrs - LinkedIn', tag: 'Leadership' },
            { title: 'People Strategy', meta: '12 hrs - Coursera', tag: 'Advanced' },
            { title: 'Performance Coaching', meta: '10 hrs - Udemy', tag: 'Intermediate' },
            { title: 'Workforce Planning', meta: '15 hrs - Educative', tag: 'Advanced' }
        ],
        Marketing: [
            { title: 'Growth Strategy', meta: '18 hrs - Coursera', tag: 'Advanced' },
            { title: 'Brand Leadership', meta: '12 hrs - LinkedIn', tag: 'Leadership' },
            { title: 'Campaign Analytics', meta: '14 hrs - Educative', tag: 'Intermediate' },
            { title: 'Leadership & Mentoring', meta: '14 hrs - LinkedIn', tag: 'Leadership' }
        ],
        Finance: [
            { title: 'Financial Planning', meta: '18 hrs - Coursera', tag: 'Advanced' },
            { title: 'Risk Analysis', meta: '15 hrs - Udemy', tag: 'Intermediate' },
            { title: 'Leadership & Mentoring', meta: '14 hrs - LinkedIn', tag: 'Leadership' },
            { title: 'Forecasting Masterclass', meta: '20 hrs - Educative', tag: 'Advanced' }
        ],
        'Customer Support': [
            { title: 'Service Operations', meta: '14 hrs - Coursera', tag: 'Intermediate' },
            { title: 'Escalation Leadership', meta: '12 hrs - LinkedIn', tag: 'Leadership' },
            { title: 'Customer Success Strategy', meta: '16 hrs - Educative', tag: 'Advanced' },
            { title: 'Leadership & Mentoring', meta: '14 hrs - LinkedIn', tag: 'Leadership' }
        ]
    };
    return deptCourseMap[values.department] || deptCourseMap.Engineering;
}

function getPredictionApiLabel(classification) {
    if (classification === 'HIGH') return 'High';
    if (classification === 'LOW') return 'Low';
    return 'Average';
}

async function fetchPredictionRecommendation(values, result) {
    try {
        const response = await fetch('/api/training_recommendations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                department: values.department,
                prediction: getPredictionApiLabel(result.classification),
                missed_deadlines: values.missedDeadlines,
                engagement_score: values.engagement
            })
        });
        if (!response.ok) throw new Error('recommendation fetch failed');
        return await response.json();
    } catch (error) {
        return null;
    }
}

function buildActionRecommendation(values, result, recommendationData) {
    if (result.classification === 'LOW') {
        const reasons = [];
        if (values.engagement < 50) reasons.push('low engagement');
        if (values.missedDeadlines > 3) reasons.push('missed deadlines');
        if (values.projectRating < 3) reasons.push('low project rating');
        if (!reasons.length) reasons.push('overall performance score');

        const hrActions = recommendationData?.hr_decision?.actions || [];
        const plan = recommendationData?.action_plan || {};
        const aiRecommendations = hrActions.length
            ? hrActions
            : ['Weekly 1:1 meeting with manager', 'Monitor weekly progress'];
        if (!hrActions.length && values.projectRating < 3) aiRecommendations.push('Assign mentor');
        if (!hrActions.length && (values.missedDeadlines > 3 || values.absentDays > 3)) aiRecommendations.push('Reduce workload');
        if (!hrActions.length && values.engagement < 50 && !aiRecommendations.includes('Assign mentor')) aiRecommendations.push('Assign mentor');

        const actionSteps = Object.entries(plan).length
            ? Object.entries(plan).map(([day, text]) => `${day} day plan: ${text}`)
            : ['Schedule meeting', 'Set performance goals'];
        if (!Object.entries(plan).length && values.missedDeadlines > 3) actionSteps.push('Weekly tracking checklist');
        if (!Object.entries(plan).length && values.projectRating < 3) actionSteps.push('Review delivery quality every week');
        if (!Object.entries(plan).length && values.engagement < 50) actionSteps.push('Add engagement follow-up plan');

        return {
            theme: 'low',
            buttonLabel: 'Schedule 1:1 Meeting',
            hideLabel: 'Hide 1:1 Meeting Plan',
            panelTitle: 'Performance Improvement Plan',
            intro: `Reason: ${reasons.join(', ')}.`,
            summaryTitle: 'AI Recommendations',
            summaryItems: aiRecommendations,
            sections: [
                {
                    title: 'AI Recommendations',
                    bullets: aiRecommendations
                },
                {
                    title: 'Action Steps',
                    bullets: actionSteps
                }
            ]
        };
    }

    if (result.classification === 'AVERAGE') {
        const apiCourses = recommendationData?.courses || [];
        const items = [];
        if (values.projectRating < 3) {
            items.push({
                title: apiCourses[0]?.name || 'Technical Skill Improvement Training',
                copy: 'Recommended because project rating is below 3.',
                tag: apiCourses[0]?.level || 'Intermediate'
            });
        }
        if (values.engagement < 50) {
            items.push({
                title: apiCourses[1]?.name || 'Employee Engagement Workshop',
                copy: 'Recommended because engagement score is below 50.',
                tag: apiCourses[1]?.level || 'Beginner'
            });
        }
        if (values.missedDeadlines > 3) {
            items.push({
                title: apiCourses[2]?.name || 'Time Management Training',
                copy: 'Recommended because missed deadlines are above 3.',
                tag: apiCourses[2]?.level || 'Beginner'
            });
        }
        if (values.certifications < 3) {
            items.push({
                title: apiCourses[3]?.name || 'Certification Upskilling Program',
                copy: 'Recommended because certifications count is below 3.',
                tag: apiCourses[3]?.level || 'Intermediate'
            });
        }
        if (!items.length && apiCourses.length) {
            items.push(...apiCourses.slice(0, 2).map(course => ({
                title: course.name,
                copy: course.reason || `Recommended from ${recommendationData?.department || values.department} development track.`,
                tag: course.level || 'Intermediate'
            })));
        }
        if (!items.length) {
            items.push({ title: 'Role-Based Skill Refresh Program', copy: 'Recommended to push performance from average to high.', tag: 'Intermediate' });
        }

        return {
            theme: 'average',
            buttonLabel: 'View Training Recommendations',
            hideLabel: 'Hide Training Recommendations',
            panelTitle: 'Training Recommendations',
            intro: recommendationData?.message || 'Recommended learning options are selected from the current weak areas.',
            summaryTitle: 'Selected Focus Areas',
            summaryCopy: recommendationData?.message || 'Recommended learning options are selected from the current weak areas.',
            type: 'cards',
            items
        };
    }

    const suggestedRole = getPromotionRole(values.jobRole);
    const increment = values.income >= 100000 ? '10%' : values.income >= 50000 ? '15%' : '20%';
    const hrActions = recommendationData?.hr_decision?.actions || [];
    const plan = recommendationData?.action_plan || {};
    const highAiRecommendations = hrActions.length
        ? hrActions
        : ['Leadership development', 'Assign high-impact projects', 'Recognize achievements'];
    if (!hrActions.length && values.certifications >= 3) highAiRecommendations.push('Include in advanced talent pool');

    const highActionSteps = Object.entries(plan).length
        ? Object.entries(plan).map(([day, text]) => `${day} day plan: ${text}`)
        : ['Nominate for promotion cycle', `Assign ${suggestedRole} responsibilities`, 'Leadership training', `Salary increment (${increment})`];
    if (!Object.entries(plan).length && values.engagement >= 85) highActionSteps.push('Present work in leadership review');
    const suggestedCourses = recommendationData?.courses?.length
        ? recommendationData.courses.map(course => ({
            title: course.name,
            meta: `${course.duration} - ${course.platform}`,
            tag: course.level || 'Advanced'
        }))
        : getSuggestedCourses(values);

    return {
        theme: 'high',
        buttonLabel: 'View Promotion Details',
        hideLabel: 'Hide Promotion Details',
        panelTitle: 'Promotion Recommendations',
        intro: recommendationData?.message || 'Current score indicates readiness for larger responsibilities and growth planning.',
        summaryTitle: 'AI Recommendations',
        summaryItems: highAiRecommendations,
        highlight: recommendationData?.hr_decision?.badge
            ? `${recommendationData.hr_decision.badge.trim()}. Recommended role upgrade: ${suggestedRole}.`
            : `This employee demonstrates strong performance. Recommended role upgrade: ${suggestedRole}.`,
        sections: [
            {
                title: 'AI Recommendations',
                bullets: highAiRecommendations
            },
            {
                title: 'Action Steps',
                bullets: highActionSteps
            },
            {
                title: 'Suggested Courses',
                bullets: suggestedCourses
            }
        ]
    };
}

function togglePredictionActionPanel(button) {
    const wrapper = button.closest('.prediction-action-wrap');
    const panel = wrapper?.querySelector('.prediction-action-panel');
    if (!panel) return;
    const isOpen = wrapper.classList.contains('is-open');
    wrapper.classList.toggle('is-open', !isOpen);
    button.textContent = !isOpen ? (button.dataset.hideLabel || button.textContent) : (button.dataset.showLabel || button.textContent);
}

function renderActionSection(values, result, recommendationData) {
    const action = buildActionRecommendation(values, result, recommendationData);
    const summaryContent = action.type === 'cards'
        ? `
            <div class="prediction-summary-card">
                <div class="prediction-summary-title">${action.summaryTitle}</div>
                <div class="prediction-summary-copy">${action.summaryCopy}</div>
            </div>
        `
        : `
            <div class="prediction-summary-card">
                <div class="prediction-summary-title">${action.summaryTitle}</div>
                <ul class="prediction-summary-list">
                    ${action.summaryItems.map(item => `<li>${item}</li>`).join('')}
                </ul>
            </div>
        `;
    const panelContent = action.type === 'cards'
        ? `<div class="prediction-action-grid">
            ${action.items.map(item => `
                <button type="button" class="prediction-action-card">
                    <div class="prediction-action-card-tag">${item.tag}</div>
                    <div class="prediction-action-card-title">${item.title}</div>
                    <div class="prediction-action-card-copy">${item.copy}</div>
                </button>
            `).join('')}
        </div>`
        : `
            ${action.highlight ? `<div class="prediction-action-highlight">${action.highlight}</div>` : ''}
            ${action.sections.map(section => `
                <div class="prediction-action-section">
                    <div class="prediction-action-section-title">${section.title}</div>
                    ${section.title === 'Suggested Courses'
                        ? `<div class="prediction-course-list">
                            ${section.bullets.map(item => `
                                <div class="prediction-course-row">
                                    <div>
                                        <div class="prediction-course-title">${item.title}</div>
                                        <div class="prediction-course-meta">${item.meta}</div>
                                    </div>
                                    <div class="prediction-course-side">
                                        <span class="prediction-course-tag">${item.tag}</span>
                                        <span class="prediction-course-link">Open</span>
                                    </div>
                                </div>
                            `).join('')}
                        </div>`
                        : `<ul class="prediction-action-bullets">
                            ${section.bullets.map(item => `<li>${item}</li>`).join('')}
                        </ul>`
                    }
                </div>
            `).join('')}
        `;

    return `
        <div class="prediction-action-wrap theme-${action.theme}">
            ${summaryContent}
            <button type="button" class="prediction-action-btn" data-show-label="${action.buttonLabel}" data-hide-label="${action.hideLabel}" onclick="togglePredictionActionPanel(this)">${action.buttonLabel}</button>
            <div class="prediction-action-panel">
                <div class="prediction-action-title">${action.panelTitle}</div>
                ${action.type === 'cards' ? '' : `<div class="prediction-action-copy">${action.intro}</div>`}
                ${panelContent}
            </div>
        </div>`;
}

function renderPredictResult(result, values, recommendationData) {
    const res = document.getElementById('predictionResult');
    if (!res) return;
    const levelClass = result.classification.toLowerCase();
    const barColor = result.classification === 'HIGH' ? '#10b981' : result.classification === 'AVERAGE' ? '#f59e0b' : '#ef4444';

    res.innerHTML = `
        <div class="prediction-result">
            <div class="prediction-eyebrow">Performance Result</div>
            <h2 class="prediction-level ${levelClass}">${result.classification}</h2>
            <div class="prediction-score">${result.score}/100</div>
            <div class="prediction-meter">
                <div class="prediction-meter-fill" style="width:${result.score}%;background:${barColor};"></div>
            </div>
            <p class="text-secondary small mb-0">Prediction uses engagement, satisfaction, project rating, work hours, missed deadlines, certifications, absent days, and training months.</p>
            <div class="prediction-meta">
                <div class="prediction-meta-card">
                    <div class="prediction-meta-label">Department</div>
                    <div class="prediction-meta-value">${values.department}</div>
                </div>
                <div class="prediction-meta-card">
                    <div class="prediction-meta-label">Role</div>
                    <div class="prediction-meta-value">${values.jobRole}</div>
                </div>
                <div class="prediction-meta-card">
                    <div class="prediction-meta-label">Engagement</div>
                    <div class="prediction-meta-value">${values.engagement}/100</div>
                </div>
                <div class="prediction-meta-card">
                    <div class="prediction-meta-label">Project Rating</div>
                    <div class="prediction-meta-value">${values.projectRating.toFixed(1)}/5</div>
                </div>
                <div class="prediction-meta-card">
                    <div class="prediction-meta-label">Worked Days</div>
                    <div class="prediction-meta-value">${result.workingDays}/30</div>
                </div>
                <div class="prediction-meta-card">
                    <div class="prediction-meta-label">Per Day Income</div>
                    <div class="prediction-meta-value">${formatCurrency(result.dailyIncome)}</div>
                </div>
                <div class="prediction-meta-card">
                    <div class="prediction-meta-label">This Month Income</div>
                    <div class="prediction-meta-value">${formatCurrency(result.adjustedIncome)}</div>
                </div>
                <div class="prediction-meta-card">
                    <div class="prediction-meta-label">Missed Deadlines</div>
                    <div class="prediction-meta-value">${values.missedDeadlines} days</div>
                </div>
            </div>
            ${renderActionSection(values, result, recommendationData)}
        </div>`;
}

runPredict = async function() {
    clearPredictErrors();
    const validFields = Object.keys(predictFieldRules).every(validatePredictField);
    const validJobSat = validateJobSatisfaction();
    if (!validFields || !validJobSat) return;

    const useAdvancedDefaults = !isAdvancedSectionOpen();
    const values = {
        department: document.getElementById('Department')?.value || '',
        jobRole: document.getElementById('Job_Role')?.value || '',
        income: getPredictFieldValue('Monthly_Income'),
        engagement: getPredictFieldValue('Engagement_Score'),
        jobSatisfaction: Number(document.querySelector('input[name="Job_Satisfaction"]:checked')?.value || 3),
        workHours: Number.isNaN(getPredictFieldValue('Work_Hours')) ? (useAdvancedDefaults ? 8 : NaN) : getPredictFieldValue('Work_Hours'),
        certifications: Number.isNaN(getPredictFieldValue('Certifications_Count')) ? (useAdvancedDefaults ? 1 : NaN) : getPredictFieldValue('Certifications_Count'),
        trainingMonths: Number.isNaN(getPredictFieldValue('Training_Periods')) ? (useAdvancedDefaults ? 1 : NaN) : getPredictFieldValue('Training_Periods'),
        missedDeadlines: Number.isNaN(getPredictFieldValue('Missed_Deadlines')) ? (useAdvancedDefaults ? 0 : NaN) : getPredictFieldValue('Missed_Deadlines'),
        absentDays: Number.isNaN(getPredictFieldValue('Absent_Days')) ? (useAdvancedDefaults ? 0 : NaN) : getPredictFieldValue('Absent_Days'),
        projectRating: Number.isNaN(getPredictFieldValue('Average_Project_Rating')) ? (useAdvancedDefaults ? 4.0 : NaN) : getPredictFieldValue('Average_Project_Rating')
    };

    const result = calculatePerformanceScore(values);
    const recommendationData = await fetchPredictionRecommendation(values, result);
    renderPredictResult(result, values, recommendationData);
};

document.addEventListener('DOMContentLoaded', function() {
    Object.keys(predictFieldRules).forEach(fieldId => {
        const el = document.getElementById(fieldId);
        if (el) el.addEventListener('input', () => validatePredictField(fieldId));
    });
    document.querySelectorAll('input[name="Job_Satisfaction"]').forEach(el => {
        el.addEventListener('change', validateJobSatisfaction);
    });
    ['crud_age','crud_income','crud_tenure','crud_eng','crud_rating','crud_absent','crud_missed'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('input', () => {
            crudTouched[id] = true;
            updateCrudFormState();
        });
        el.addEventListener('blur', () => {
            crudTouched[id] = true;
            updateCrudFormState();
        });
    });
    ['crud_jobsat','crud_dept','crud_role','crud_marital'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('change', () => {
            crudTouched[id] = true;
            updateCrudFormState();
        });
    });
    document.getElementById('crud_name')?.addEventListener('input', () => {
        crudTouched.crud_name = true;
        updateCrudFormState();
    });
    document.getElementById('crud_name')?.addEventListener('blur', () => {
        crudTouched.crud_name = true;
        updateCrudFormState();
    });
    resetCrudTouched();
    updateCrudFormState();
});

async function showTrainingInCard(dept, prediction, missed, engagement) {
    const box = document.getElementById('training-inline');
    const btn = document.getElementById('train-btn');
    if (!box) return;

    const isHigh = prediction === 'High';

    // Toggle hide/show
    if (box.style.display !== 'none') {
        box.style.display = 'none';
        btn.innerHTML = isHigh
            ? '<i class="bi bi-trophy-fill me-2"></i>View Promotion Recommendation'
            : '<i class="bi bi-book-fill me-2"></i>Get Training Recommendations';
        return;
    }

    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Loading...';
    btn.disabled = true;

    try {
        const data = await fetch('/api/training_recommendations', {
            method: 'POST',
            headers: {'Content-Type':'application/json'},
            body: JSON.stringify({department: dept, prediction, missed_deadlines: missed, engagement_score: engagement})
        }).then(r => r.json());

        const pIcon = p => ({'Coursera':'🎓','Udemy':'📚','LinkedIn':'💼','Google':'🔍','HubSpot':'🧲','Trailhead':'⚡','Educative':'💻'}[p] || '📖');

        if (isHigh) {
            // ── PROMOTION CARD ──
            box.innerHTML = `
                <div style="border-top:1px solid rgba(16,185,129,.2);padding-top:.75rem;text-align:left;">

                    <div style="background:rgba(16,185,129,.08);border:1px solid rgba(16,185,129,.25);border-radius:12px;padding:1rem 1.1rem;margin-bottom:.8rem;">
                        <div style="font-size:.7rem;text-transform:uppercase;letter-spacing:.07em;color:#10b981;font-weight:700;margin-bottom:.5rem;">
                            <i class="bi bi-trophy-fill me-1"></i>Promotion Recommendation
                        </div>
                        <div style="font-size:.82rem;color:#d1fae5;line-height:1.6;">
                            This employee demonstrates <strong style="color:#10b981;">outstanding performance</strong>.
                            Strongly recommended for promotion to the next level.
                        </div>
                    </div>

                    <!-- Promotion Steps -->
                    <div style="font-size:.68rem;text-transform:uppercase;letter-spacing:.06em;color:#94a3b8;font-weight:700;margin-bottom:.5rem;">
                        <i class="bi bi-list-check me-1" style="color:#10b981;"></i>Promotion Action Steps
                    </div>
                    <div style="display:flex;flex-direction:column;gap:.4rem;margin-bottom:.8rem;">
                        ${[
                            {icon:'bi-1-circle-fill', text:'Nominate for next promotion cycle', color:'#10b981'},
                            {icon:'bi-2-circle-fill', text:'Assign as Team Lead / Senior role', color:'#3b82f6'},
                            {icon:'bi-3-circle-fill', text:'Enroll in Leadership Development Program', color:'#8b5cf6'},
                            {icon:'bi-4-circle-fill', text:'Increase salary band review priority', color:'#f59e0b'},
                        ].map(s => `
                            <div style="display:flex;align-items:center;gap:.6rem;background:rgba(255,255,255,.03);border-radius:8px;padding:.5rem .7rem;">
                                <i class="bi ${s.icon}" style="color:${s.color};font-size:.85rem;flex-shrink:0;"></i>
                                <span style="font-size:.8rem;color:#e2e8f0;">${s.text}</span>
                            </div>`).join('')}
                    </div>

                    <!-- Advanced Courses for High performers -->
                    <div style="font-size:.68rem;text-transform:uppercase;letter-spacing:.06em;color:#94a3b8;font-weight:700;margin-bottom:.5rem;">
                        <i class="bi bi-mortarboard-fill me-1" style="color:#10b981;"></i>${dept} — Advanced Growth Courses
                    </div>
                    <div style="display:flex;flex-direction:column;gap:.4rem;">
                        ${data.courses.map(c => `
                            <div style="background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);border-radius:9px;padding:.65rem .85rem;display:flex;align-items:center;justify-content:space-between;gap:.5rem;">
                                <div style="flex:1;min-width:0;">
                                    <div style="font-size:.79rem;font-weight:600;color:white;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                        ${pIcon(c.platform)} ${c.name}
                                    </div>
                                    <div style="font-size:.69rem;color:#64748b;margin-top:.15rem;">
                                        <i class="bi bi-clock me-1"></i>${c.duration} · ${c.platform}
                                    </div>
                                </div>
                                <div style="display:flex;flex-direction:column;align-items:flex-end;gap:.25rem;flex-shrink:0;">
                                    <span style="font-size:.6rem;font-weight:700;padding:2px 6px;border-radius:5px;background:rgba(16,185,129,.15);color:#10b981;">${c.level}</span>
                                    <a href="${c.url}" target="_blank" style="font-size:.67rem;color:#60a5fa;text-decoration:none;">
                                        <i class="bi bi-box-arrow-up-right"></i> Open
                                    </a>
                                </div>
                            </div>`).join('')}
                    </div>

                </div>`;

        } else {
            // ── TRAINING COURSES CARD (Average / Low) ──
            const color = prediction === 'Low' ? '#ef4444' : '#f59e0b';
            box.innerHTML = `
                <div style="border-top:1px solid rgba(255,255,255,.07);padding-top:.75rem;text-align:left;">

                    <div style="font-size:.68rem;text-transform:uppercase;letter-spacing:.07em;color:${color};font-weight:700;margin-bottom:.6rem;">
                        <i class="bi bi-mortarboard-fill me-1"></i>${dept} — Recommended Courses
                    </div>

                    <div style="display:flex;flex-direction:column;gap:.45rem;">
                        ${data.courses.map(c => `
                            <div style="background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);border-radius:9px;padding:.65rem .85rem;display:flex;align-items:center;justify-content:space-between;gap:.5rem;">
                                <div style="flex:1;min-width:0;">
                                    <div style="font-size:.8rem;font-weight:600;color:white;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                                        ${pIcon(c.platform)} ${c.name}
                                    </div>
                                    <div style="font-size:.7rem;color:#64748b;margin-top:.15rem;">
                                        <i class="bi bi-clock me-1"></i>${c.duration} · ${c.platform}
                                    </div>
                                </div>
                                <div style="display:flex;flex-direction:column;align-items:flex-end;gap:.25rem;flex-shrink:0;">
                                    <span style="font-size:.6rem;font-weight:700;padding:2px 6px;border-radius:5px;background:rgba(59,130,246,.15);color:#60a5fa;">${c.level}</span>
                                    <a href="${c.url}" target="_blank" style="font-size:.67rem;color:#60a5fa;text-decoration:none;">
                                        <i class="bi bi-box-arrow-up-right"></i> Open
                                    </a>
                                </div>
                            </div>`).join('')}
                    </div>

                    ${data.extra && data.extra.length ? `
                    <div style="margin-top:.6rem;padding-top:.6rem;border-top:1px solid rgba(245,158,11,.15);">
                        <div style="font-size:.67rem;text-transform:uppercase;letter-spacing:.06em;color:#f59e0b;font-weight:700;margin-bottom:.5rem;">
                            <i class="bi bi-exclamation-triangle-fill me-1"></i>Priority — Detected Issues
                        </div>
                        ${data.extra.map(c => `
                            <div style="background:rgba(245,158,11,.06);border:1px solid rgba(245,158,11,.18);border-radius:9px;padding:.6rem .85rem;margin-bottom:.4rem;">
                                <div style="font-size:.79rem;font-weight:600;color:#fbbf24;">${pIcon(c.platform)} ${c.name}</div>
                                <div style="font-size:.7rem;color:#94a3b8;margin:.15rem 0;">${c.reason}</div>
                                <a href="${c.url}" target="_blank" style="font-size:.69rem;color:#60a5fa;text-decoration:none;">
                                    <i class="bi bi-box-arrow-up-right me-1"></i>Open Course
                                </a>
                            </div>`).join('')}
                    </div>` : ''}

                </div>`;
        }

        box.style.display = 'block';
        btn.innerHTML = isHigh
            ? '<i class="bi bi-x-circle me-2"></i>Hide Promotion Details'
            : '<i class="bi bi-x-circle me-2"></i>Hide Recommendations';
        btn.disabled = false;

    } catch(e) {
        box.innerHTML = `<div style="color:#f87171;font-size:.8rem;text-align:center;padding:.5rem;">Failed to load. Try again.</div>`;
        box.style.display = 'block';
        btn.innerHTML = isHigh
            ? '<i class="bi bi-trophy-fill me-2"></i>View Promotion Recommendation'
            : '<i class="bi bi-book-fill me-2"></i>Get Training Recommendations';
        btn.disabled = false;
    }
}
 
async function loadAllTrainingRecs() {
    const el = document.getElementById('training-recs-list'); if(!el)return;
    el.innerHTML = '<div class="text-center py-3 text-secondary small">Loading...</div>';
    try {
        const data = await fetch('/api/all_training_recommendations').then(r=>r.json());
        el.innerHTML = data.map(emp => {
            const bc = emp.prediction==='Low'?'status-low':emp.prediction==='High'?'status-high':'status-avg';
            const platformIcon = p=>({'Coursera':'🎓','Udemy':'📚','LinkedIn':'💼','Google':'🔍','HubSpot':'🧲'}[p]||'📖');
            return `
                <div class="ai-rec-card">
                    <div class="d-flex justify-content-between align-items-center mb-2">
                        <span class="fw-bold text-white">${emp.employee}</span>
                        <span class="status-badge ${bc}">${emp.prediction}</span>
                    </div>
                    <div class="text-secondary small mb-2">${emp.dept}</div>
                    ${emp.courses.map(c=>`
                        <div style="display:flex;align-items:center;justify-content:space-between;padding:5px 0;border-bottom:1px solid rgba(255,255,255,.04);">
                            <span style="font-size:.78rem;color:#94a3b8;">${platformIcon(c.platform)} ${c.name}</span>
                            <a href="${c.url}" target="_blank" style="font-size:.7rem;color:#60a5fa;text-decoration:none;white-space:nowrap;margin-left:8px;">Open ↗</a>
                        </div>`).join('')}
                </div>`;
        }).join('');
    } catch(e) { el.innerHTML = '<p class="text-secondary text-center small">Failed to load</p>'; }
}
 
// ═══════════════════════════════════════════════
//  EMPLOYEE TABLE — Feature 3 (Dept-wise)
// ═══════════════════════════════════════════════
async function loadEmployees() {
    const tbody = document.getElementById('employeeTableBody'); if(!tbody)return;
    tbody.innerHTML = '<tr><td colspan="7" class="text-center py-5 text-secondary">Loading...</td></tr>';
    try {
        const res  = await fetch('/api/employees?page=1&per_page=10000').then(r=>r.json());
        allEmployees      = res.data || [];
        filteredEmployees = [...allEmployees];
 
        // Show dept filter label if HR Manager
        const deptLabel = document.getElementById('dept-access-label');
        if(deptLabel && res.user_dept !== 'All') {
            deptLabel.textContent = `Showing: ${res.user_dept} Department only`;
            deptLabel.style.display = 'block';
        }
 
        currentPage = 1;
        renderTable();
    } catch(e) {
        tbody.innerHTML=`<tr><td colspan="7" class="text-center text-danger py-5">${e}</td></tr>`;
    }
}
 
function filterEmployees() {
    const q    = (document.getElementById('search-emp')?.value||'').toLowerCase();
    const dept = (document.getElementById('dept-emp')?.value||'');
    const perf = (document.getElementById('perf-emp')?.value||'');
    filteredEmployees = allEmployees.filter(e => {
        const mq = !q || e.Employee_Name?.toLowerCase().includes(q)||e.Department?.toLowerCase().includes(q)||String(e.Employee_ID).includes(q);
        const md = !dept || dept==='' || e.Department===dept;
        const mp = !perf || perf==='' || e.Performance_Label===perf;
        return mq&&md&&mp;
    });
    currentPage=1; renderTable();
}
 
function renderTable() {
    const tbody=document.getElementById('employeeTableBody'); if(!tbody)return;
    const start=(currentPage-1)*rowsPerPage, page=filteredEmployees.slice(start,start+rowsPerPage);
    const total=filteredEmployees.length, pages=Math.ceil(total/rowsPerPage)||1;
    const bc=p=>p==='High'?'status-high':p==='Low'?'status-low':'status-avg';
    const ec=v=>v>75?'var(--success-color)':v>50?'var(--warning-color)':'var(--danger-color)';
 
    const role = document.body.dataset.role || 'employee';
    tbody.innerHTML = page.length ? page.map(e=>`
        <tr>
            <td class="text-white-50 small">#${e.Employee_ID}</td>
            <td style="font-weight:500;">${e.Employee_Name}</td>
            <td>${e.Department}</td>
            <td class="text-secondary small">${e.Job_Role}</td>
            <td>
                <div style="display:flex;align-items:center;gap:8px;">
                    <div class="prog-bar"><div class="prog-fill" style="width:${e.Engagement_Score}%;background:${ec(e.Engagement_Score)};"></div></div>
                    <span class="small text-white-50">${e.Engagement_Score}%</span>
                </div>
            </td>
            <td><span class="status-badge ${bc(e.Performance_Label)}">${e.Performance_Label}</span></td>
            <td style="white-space:nowrap;min-width:90px;">
                ${role !== 'employee' ? `<button class="btn btn-sm btn-outline-warning border-0 me-1" onclick="openEditModal('${e.Employee_ID}')" title="Edit"><i class="bi bi-pencil"></i></button>` : ''}
                ${['admin','hr_manager'].includes(role) ? `<button class="btn btn-sm btn-outline-danger border-0" onclick="deleteEmployee('${e.Employee_ID}')" title="Delete"><i class="bi bi-trash"></i></button>` : ''}
                ${role === 'employee' ? `<span class="text-secondary small">—</span>` : ''}
            </td>
        </tr>`).join('')
    : '<tr><td colspan="7" class="text-center py-4 text-secondary">No records found</td></tr>';
 
    const cl=document.getElementById('emp-count-badge'); if(cl)cl.textContent=total.toLocaleString()+' records';
    const ctrl=document.getElementById('pagination-controls');
    if(ctrl)ctrl.innerHTML=`
        <button class="btn btn-sm btn-outline-secondary ${currentPage<=1?'disabled':''}" onclick="changePage(-1)"><i class="bi bi-chevron-left"></i> Prev</button>
        <span class="text-white-50 small">Page ${currentPage} of ${pages} · ${total} employees</span>
        <button class="btn btn-sm btn-outline-secondary ${currentPage>=pages?'disabled':''}" onclick="changePage(1)">Next <i class="bi bi-chevron-right"></i></button>`;
}
function changePage(d){ const tp=Math.ceil(filteredEmployees.length/rowsPerPage)||1,np=currentPage+d; if(np>=1&&np<=tp){currentPage=np;renderTable();} }
 
// ═══════════════════════════════════════════════
//  FEATURE 2: INDIVIDUAL EMPLOYEE TREND CHART
// ═══════════════════════════════════════════════
async function showEmployeeTrend(empId, empName) {
    const modal = new bootstrap.Modal(document.getElementById('trendModal'));
    document.getElementById('trendModalTitle').textContent = ` Performance Trend — ${empName}`;
    const body = document.getElementById('trendModalBody');
    body.innerHTML = '<div class="text-center py-4"><div class="spinner-glow mx-auto"></div></div>';
    modal.show();
 
    try {
        const data = await fetch(`/api/employee_trend/${empId}`).then(r=>r.json());
        const trend = data.trend || [];
        const labels= trend.map(t=>t.month);
        const scores= trend.map(t=>t.score);
        const colors= trend.map(t=>t.prediction==='High'?'#10b981':t.prediction==='Average'?'#f59e0b':'#ef4444');
 
        // Improvement indicator
        const firstLabel = trend[0]?.prediction || 'N/A';
        const lastLabel  = trend[trend.length-1]?.prediction || 'N/A';
        const improved   = firstLabel !== lastLabel;
        const improveBadge = improved
            ? `<span style="background:rgba(16,185,129,.15);color:#10b981;border:1px solid rgba(16,185,129,.3);font-size:.72rem;font-weight:700;padding:2px 9px;border-radius:999px;">📈 Improvement Detected!</span>`
            : `<span style="background:rgba(59,130,246,.15);color:#60a5fa;border:1px solid rgba(59,130,246,.3);font-size:.72rem;font-weight:700;padding:2px 9px;border-radius:999px;">Stable</span>`;
 
        body.innerHTML = `
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:1rem;flex-wrap:wrap;">
                <div class="text-secondary small">Jan → ${firstLabel}</div>
                <div class="text-secondary small">→</div>
                <div class="text-secondary small">Jun → ${lastLabel}</div>
                ${improveBadge}
            </div>
            <div style="height:240px;margin-bottom:1rem;"><canvas id="empTrendChart"></canvas></div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
                ${trend.map(t=>`
                    <div style="flex:1;min-width:80px;background:rgba(255,255,255,.03);border-radius:10px;padding:.6rem;text-align:center;border:1px solid rgba(255,255,255,.07);">
                        <div style="font-size:.7rem;color:#94a3b8;">${t.month}</div>
                        <div style="font-size:1.1rem;font-weight:700;color:${t.prediction==='High'?'#10b981':t.prediction==='Average'?'#f59e0b':'#ef4444'}">${t.prediction}</div>
                        <div style="font-size:.68rem;color:#64748b;">Score: ${t.score}</div>
                    </div>`).join('')}
            </div>`;
 
        const ctx = document.getElementById('empTrendChart').getContext('2d');
        if(empTrendChartInst) empTrendChartInst.destroy();
        empTrendChartInst = new Chart(ctx, {
            type: 'line',
            data: {
                labels: labels,
                datasets: [{
                    label: 'Performance Score',
                    data:  scores,
                    borderColor: '#3b82f6',
                    backgroundColor: 'rgba(59,130,246,.1)',
                    borderWidth: 2.5,
                    tension: 0.4,
                    pointBackgroundColor: colors,
                    pointRadius: 6,
                    pointHoverRadius: 8,
                    fill: true
                }]
            },
            options: {
                responsive:true, maintainAspectRatio:false,
                scales:{
                    y:{min:0,max:100,grid:{color:'rgba(255,255,255,.05)'},ticks:{color:'#94a3b8'}},
                    x:{grid:{display:false},ticks:{color:'#94a3b8'}}
                },
                plugins:{
                    legend:{labels:{color:'#cbd5e1'}},
                    tooltip:{callbacks:{afterLabel:ctx=>{const idx=ctx.dataIndex;return `Status: ${trend[idx].prediction}`;}}}
                }
            }
        });
 
    } catch(e) { body.innerHTML=`<p class="text-danger text-center">Failed: ${e}</p>`; }
}
 
// ═══════════════════════════════════════════════
//  EMPLOYEE VIEW / CRUD
// ═══════════════════════════════════════════════
async function viewEmployee(id) {
    const modalEl=document.getElementById('employeeModal'); if(!modalEl)return;
    const modal=bootstrap.Modal.getInstance(modalEl)||new bootstrap.Modal(modalEl);
    const body =document.getElementById('employeeModalBody');
    body.innerHTML='<div class="text-center py-5"><div class="spinner-border text-primary"></div></div>';
    modal.show();
    try {
        const emp=await fetch(`/api/employee/${id}`).then(r=>r.json());
        if(emp.error){body.innerHTML=`<p class="text-danger text-center">${emp.error}</p>`;return;}
        body.innerHTML=`
            <div class="row">
                <div class="col-md-4 text-center border-end border-secondary">
                    <i class="bi bi-person-circle display-1 text-white mb-2"></i>
                    <h4 class="text-white fw-bold">${emp.Employee_Name}</h4>
                    <p class="text-primary">${emp.Job_Role}</p>
                    <p class="text-secondary">${emp.Department}</p>
                    <span class="badge bg-secondary mb-2">${emp.Marital_Status} · Age ${emp.Age}</span>
                    <div class="glass-card p-2 text-center mt-2">
                        <small class="text-secondary d-block">Performance</small>
                        <h3 class="text-white mb-0">${emp.Performance_Label}</h3>
                        <div class="small text-secondary mt-1">${emp.Performance_Score || '--'}/100</div>
                    </div>

                </div>
                <div class="col-md-8 ps-md-4">
                    <h5 class="text-secondary mb-3">Key Metrics</h5>
                    <div class="row g-3">
                        <div class="col-6"><label class="small text-secondary">Engagement Score</label><div class="fs-5 text-white">${emp.Engagement_Score}/100</div></div>
                        <div class="col-6"><label class="small text-secondary">Monthly Income</label><div class="fs-5 text-white">₹${Number(emp.Monthly_Income).toLocaleString()}</div></div>
                        <div class="col-6"><label class="small text-secondary">Tenure</label><div class="fs-5 text-white">${emp.Years_at_Company} yrs</div></div>
                        <div class="col-6"><label class="small text-secondary">Project Rating</label><div class="fs-5 text-white">${emp.Average_Project_Rating}/5</div></div>
                        <div class="col-6"><label class="small text-secondary">Absent Days</label><div class="fs-5 text-white">${emp.Absenteeism_Days}</div></div>
                        <div class="col-6"><label class="small text-secondary">Missed Deadlines</label><div class="fs-5 text-white">${emp.Missed_Deadlines}</div></div>
                    </div>
                </div>
            </div>`;
    } catch(e){body.innerHTML=`<p class="text-danger text-center">${e}</p>`;}
}
 
function openAddModal(){
    try {
        crudFormMode = 'add';
        resetCrudTouched();
        clearCrudFormErrors();
        toggleCrudAdvancedFields(false);

        // Reset title
        const title = document.getElementById('crudModalTitle');
        if (title) title.textContent = 'Add Employee';

        // Clear hidden id
        const cid = document.getElementById('crud_id');
        if (cid) cid.value = '';

        const defaults = {
            crud_name: '',
            crud_age: '',
            crud_income: '',
            crud_tenure: '1',
            crud_eng: '75',
            crud_absent: '0',
            crud_missed: '2',
            crud_rating: '3.5'
        };
        Object.entries(defaults).forEach(([fid, value]) => {
            const el = document.getElementById(fid);
            if (el) el.value = value;
        });

        // Reset selects
        ['crud_dept','crud_marital','crud_jobsat'].forEach(fid => {
            const el = document.getElementById(fid);
            if (el) el.selectedIndex = 0;
        });

        // Populate job roles for default dept
        updateCrudRoles();
        const jobSat = document.getElementById('crud_jobsat');
        if (jobSat) jobSat.value = '3';

        // Reset performance preview
        updateCrudFormState();

        // Show modal using data-bs-toggle approach
        const modalEl = document.getElementById('crudEmployeeModal');
        if (!modalEl) { alert('Modal not found!'); return; }

        // Hide any existing backdrop/modal
        document.querySelectorAll('.modal-backdrop').forEach(el => el.remove());
        document.body.classList.remove('modal-open');
        document.body.style.removeProperty('overflow');
        document.body.style.removeProperty('padding-right');

        const bsModal = new bootstrap.Modal(modalEl, {backdrop: true, keyboard: true});
        bsModal.show();

    } catch(err) {
        console.error('openAddModal error:', err);
        alert('Error: ' + err.message);
    }
}
async function openEditModal(id){
    crudFormMode = 'edit';
    resetCrudTouched();
    clearCrudFormErrors();
    toggleCrudAdvancedFields(true);
    document.getElementById('crudModalTitle').textContent = 'Edit Employee';
    document.getElementById('crudEmployeeForm')?.reset();

    // Open modal — destroy existing instance first
    const modalEl2 = document.getElementById('crudEmployeeModal');
    const existing2 = bootstrap.Modal.getInstance(modalEl2);
    if (existing2) existing2.hide();
    const modal = new bootstrap.Modal(modalEl2);
    setTimeout(() => modal.show(), existing2 ? 300 : 0);

    try {
        const emp = await fetch(`/api/employee/${id}`).then(r => r.json());
        if (emp.error) { alert('Employee not found'); return; }

        // Fill text/number inputs
        const fill = (id, val) => {
            const el = document.getElementById(id);
            if (!el) return;
            const v = String(val ?? '').trim();
            if (v && v !== '0' && v !== 'nan') el.value = v;
        };

        document.getElementById('crud_id').value = id;
        fill('crud_name',    emp.Employee_Name);
        fill('crud_age',     emp.Age);
        fill('crud_income',  emp.Monthly_Income);
        fill('crud_tenure',  emp.Years_at_Company || emp.Years_in_Current_Role);
        fill('crud_eng',     emp.Engagement_Score);
        fill('crud_absent',  emp.Absenteeism_Days || emp.Absent_Days);
        fill('crud_missed',  emp.Missed_Deadlines);
        fill('crud_rating',  emp.Average_Project_Rating);

        // Selects
        const setSelect = (id, val) => {
            const el = document.getElementById(id);
            if (!el || !val) return;
            el.value = String(val);
        };
        setSelect('crud_jobsat',  emp.Job_Satisfaction || 3);
        setSelect('crud_marital', emp.Marital_Status   || 'Single');

        // Department → populate roles → select correct role
        const MODEL_ROLES = {
            "Engineering":      ["Software Engineer", "Senior Developer", "Tech Lead"],
            "Sales":            ["Sales Executive", "Sales Manager"],
            "HR":               ["HR Manager", "HR Executive"],
            "Finance":          ["Financial Analyst"],
            "Marketing":        ["Marketing Executive", "Marketing Manager"],
            "Customer Support": ["Support Executive", "Support Lead"]
        };

        // Dept: use filter selection if active, else employee's actual dept
        const filteredDept = document.getElementById('dept-emp')?.value || '';
        const dept    = (filteredDept && filteredDept !== '') ? filteredDept : (emp.Department || 'Engineering');
        const jobRole = String(emp.Job_Role || '').trim();
        const deptEl  = document.getElementById('crud_dept');
        const roleEl  = document.getElementById('crud_role');

        // 1. Set dept dropdown
        if (deptEl) deptEl.value = dept;

        // 2. Clear role dropdown first, then populate fresh
        if (roleEl) {
            roleEl.innerHTML = ''; // clear all options first!
            const roles = MODEL_ROLES[dept] || ["Software Engineer"];
            roles.forEach(r => {
                const opt = document.createElement('option');
                opt.value = r; opt.text = r;
                roleEl.appendChild(opt);
            });
            // 3. Select matching role only if it's valid for this dept
            const validSet = new Set(roles.map(r => r.toLowerCase()));
            if (jobRole && validSet.has(jobRole.toLowerCase())) {
                roleEl.value = jobRole;
            } else {
                roleEl.selectedIndex = 0; // first role of this dept
            }
        }

        updateCrudFormState();

    } catch(e) {
        console.error('openEditModal error:', e);
    }
}
function clearCrudFormErrors() {
    const errorBox = document.getElementById('crud-form-error');
    if (errorBox) {
        errorBox.style.display = 'none';
        errorBox.innerHTML = '';
    }
    document.querySelectorAll('#crudEmployeeForm .is-invalid').forEach(el => el.classList.remove('is-invalid'));
    [
        'crud_name','crud_dept','crud_role','crud_marital',
        'crud_age','crud_income','crud_tenure','crud_eng','crud_jobsat','crud_rating','crud_absent','crud_missed'
    ].forEach(id => {
        const error = document.getElementById(`${id}_error`);
        if (error) error.textContent = '';
    });
}
let crudFormMode = 'add';
let crudTouched = {};
function resetCrudTouched() {
    crudTouched = {
        crud_name: false,
        crud_dept: false,
        crud_role: false,
        crud_marital: false,
        crud_age: false,
        crud_income: false,
        crud_tenure: false,
        crud_eng: false,
        crud_jobsat: false,
        crud_rating: false,
        crud_absent: false,
        crud_missed: false
    };
}
function toggleCrudAdvancedFields(show) {
    document.querySelectorAll('.crud-advanced-only').forEach(el => {
        el.classList.toggle('crud-hidden', !show);
    });
}
function showCrudFormErrors(errors, invalidFieldIds = []) {
    const errorBox = document.getElementById('crud-form-error');
    if (errorBox) {
        errorBox.innerHTML = errors.map(msg => `<div>${msg}</div>`).join('');
        errorBox.style.display = 'block';
    }
    invalidFieldIds.forEach(id => document.getElementById(id)?.classList.add('is-invalid'));
}
function getCrudNumberValue(fieldId, parser = parseInt) {
    const el = document.getElementById(fieldId);
    if (!el) return { raw: '', value: NaN };
    const raw = el.value.trim();
    return { raw, value: raw === '' ? NaN : parser(raw) };
}
function setCrudFieldError(fieldId, message = '') {
    const input = document.getElementById(fieldId);
    const error = document.getElementById(`${fieldId}_error`);
    if (input) input.classList.toggle('is-invalid', !!message);
    if (error) error.textContent = message;
}
function isCrudFieldVisible(fieldId) {
    const input = document.getElementById(fieldId);
    if (!input) return false;
    const wrapper = input.closest('.crud-advanced-only');
    if (!wrapper) return true;
    return !wrapper.classList.contains('crud-hidden');
}
function validateCrudEmployeeForm(options = {}) {
    const { showAll = false } = options;
    const name = document.getElementById('crud_name')?.value.trim() || '';
    const errors = [];
    const invalidFields = [];
    const visibleInvalidFields = [];
    const shouldShow = fieldId => crudFormMode === 'add' || showAll || crudTouched[fieldId];
    const payload = {
        Employee_Name: name,
        Department: document.getElementById('crud_dept')?.value || 'Engineering',
        Job_Role: document.getElementById('crud_role')?.value || '',
        Marital_Status: document.getElementById('crud_marital')?.value || 'Single',
        Job_Satisfaction: parseInt(document.getElementById('crud_jobsat')?.value || '3', 10)
    };

    const numberFields = {
        crud_age: ['Age', parseInt],
        crud_income: ['Monthly Income', parseInt],
        crud_tenure: ['Tenure', parseInt],
        crud_eng: ['Engagement Score', parseInt],
        crud_rating: ['Average Project Rating', parseFloat],
        crud_absent: ['Absent Days', parseInt],
        crud_missed: ['Missed Deadlines', parseInt]
    };

    const values = {};
    Object.entries(numberFields).forEach(([fieldId, [label, parser]]) => {
        if (!isCrudFieldVisible(fieldId)) {
            setCrudFieldError(fieldId, '');
            return;
        }
        const result = getCrudNumberValue(fieldId, parser);
        values[fieldId] = result.value;
        if (result.raw === '') {
            errors.push(`${label} is required`);
            invalidFields.push(fieldId);
            if (shouldShow(fieldId)) {
                visibleInvalidFields.push(fieldId);
                setCrudFieldError(fieldId, `${label} is required`);
            } else {
                setCrudFieldError(fieldId, '');
            }
            return;
        }
        if (Number.isNaN(result.value)) {
            errors.push(`${label} must be a valid number`);
            invalidFields.push(fieldId);
            if (shouldShow(fieldId)) {
                visibleInvalidFields.push(fieldId);
                setCrudFieldError(fieldId, `${label} must be a valid number`);
            } else {
                setCrudFieldError(fieldId, '');
            }
            return;
        }
        setCrudFieldError(fieldId, '');
    });

    if (!name) {
        errors.push('Full Name is required');
        invalidFields.push('crud_name');
        if (shouldShow('crud_name')) {
            visibleInvalidFields.push('crud_name');
            setCrudFieldError('crud_name', 'Full Name is required');
        } else {
            setCrudFieldError('crud_name', '');
        }
    } else if (!/^[A-Za-z]+(?: [A-Za-z]+)*$/.test(name)) {
        errors.push('Full Name must contain letters only');
        invalidFields.push('crud_name');
        if (shouldShow('crud_name')) {
            visibleInvalidFields.push('crud_name');
            setCrudFieldError('crud_name', 'Full Name must contain letters only');
        } else {
            setCrudFieldError('crud_name', '');
        }
    } else {
        setCrudFieldError('crud_name', '');
    }
    if (!payload.Department) {
        errors.push('Department is required');
        invalidFields.push('crud_dept');
        if (shouldShow('crud_dept')) {
            visibleInvalidFields.push('crud_dept');
            setCrudFieldError('crud_dept', 'Department is required');
        } else {
            setCrudFieldError('crud_dept', '');
        }
    } else {
        setCrudFieldError('crud_dept', '');
    }
    if (!payload.Job_Role) {
        errors.push('Job Role is required');
        invalidFields.push('crud_role');
        if (shouldShow('crud_role')) {
            visibleInvalidFields.push('crud_role');
            setCrudFieldError('crud_role', 'Job Role is required');
        } else {
            setCrudFieldError('crud_role', '');
        }
    } else {
        setCrudFieldError('crud_role', '');
    }
    if (!payload.Marital_Status) {
        errors.push('Marital Status is required');
        invalidFields.push('crud_marital');
        if (shouldShow('crud_marital')) {
            visibleInvalidFields.push('crud_marital');
            setCrudFieldError('crud_marital', 'Marital Status is required');
        } else {
            setCrudFieldError('crud_marital', '');
        }
    } else {
        setCrudFieldError('crud_marital', '');
    }
    if (!Number.isNaN(values.crud_age) && (values.crud_age < 18 || values.crud_age > 60)) {
        errors.push('Age must be between 18 and 60');
        invalidFields.push('crud_age');
        if (shouldShow('crud_age')) {
            visibleInvalidFields.push('crud_age');
            setCrudFieldError('crud_age', 'Age must be between 18 and 60');
        } else {
            setCrudFieldError('crud_age', '');
        }
    }
    if (!Number.isNaN(values.crud_income) && values.crud_income < 10000) {
        errors.push('Monthly Income must be at least 10000');
        invalidFields.push('crud_income');
        if (shouldShow('crud_income')) {
            visibleInvalidFields.push('crud_income');
            setCrudFieldError('crud_income', 'Monthly Income must be at least 10000');
        } else {
            setCrudFieldError('crud_income', '');
        }
    }
    if (!Number.isNaN(values.crud_tenure) && (values.crud_tenure < 0 || values.crud_tenure > 25)) {
        errors.push('Tenure must be between 0 and 25');
        invalidFields.push('crud_tenure');
        if (shouldShow('crud_tenure')) {
            visibleInvalidFields.push('crud_tenure');
            setCrudFieldError('crud_tenure', 'Tenure must be between 0 and 25');
        } else {
            setCrudFieldError('crud_tenure', '');
        }
    }
    if (!Number.isNaN(values.crud_eng) && (values.crud_eng < 0 || values.crud_eng > 100)) {
        errors.push('Engagement Score must be between 0 and 100');
        invalidFields.push('crud_eng');
        if (shouldShow('crud_eng')) {
            visibleInvalidFields.push('crud_eng');
            setCrudFieldError('crud_eng', 'Engagement Score must be between 0 and 100');
        } else {
            setCrudFieldError('crud_eng', '');
        }
    }
    if (isCrudFieldVisible('crud_jobsat') && (payload.Job_Satisfaction < 1 || payload.Job_Satisfaction > 5)) {
        errors.push('Job Satisfaction must be between 1 and 5');
        invalidFields.push('crud_jobsat');
        if (shouldShow('crud_jobsat')) {
            visibleInvalidFields.push('crud_jobsat');
            setCrudFieldError('crud_jobsat', 'Job Satisfaction must be between 1 and 5');
        } else {
            setCrudFieldError('crud_jobsat', '');
        }
    }
    if (isCrudFieldVisible('crud_rating') && !Number.isNaN(values.crud_rating) && (values.crud_rating < 1 || values.crud_rating > 5)) {
        errors.push('Average Project Rating must be between 1 and 5');
        invalidFields.push('crud_rating');
        if (shouldShow('crud_rating')) {
            visibleInvalidFields.push('crud_rating');
            setCrudFieldError('crud_rating', 'Average Project Rating must be between 1 and 5');
        } else {
            setCrudFieldError('crud_rating', '');
        }
    }
    if (isCrudFieldVisible('crud_absent') && !Number.isNaN(values.crud_absent) && (values.crud_absent < 0 || values.crud_absent > 6)) {
        errors.push('Absent Days must be between 0 and 6');
        invalidFields.push('crud_absent');
        if (shouldShow('crud_absent')) {
            visibleInvalidFields.push('crud_absent');
            setCrudFieldError('crud_absent', 'Absent Days must be between 0 and 6');
        } else {
            setCrudFieldError('crud_absent', '');
        }
    }
    if (isCrudFieldVisible('crud_missed') && !Number.isNaN(values.crud_missed) && (values.crud_missed < 2 || values.crud_missed > 6)) {
        errors.push('Missed Deadlines must be between 2 and 6');
        invalidFields.push('crud_missed');
        if (shouldShow('crud_missed')) {
            visibleInvalidFields.push('crud_missed');
            setCrudFieldError('crud_missed', 'Missed Deadlines must be between 2 and 6');
        } else {
            setCrudFieldError('crud_missed', '');
        }
    }

    payload.Age = values.crud_age;
    payload.Monthly_Income = values.crud_income;
    payload.Years_at_Company = values.crud_tenure;
    payload.Engagement_Score = values.crud_eng;
    payload.Average_Project_Rating = values.crud_rating;
    payload.Absenteeism_Days = values.crud_absent;
    payload.Missed_Deadlines = values.crud_missed;

    return {
        isValid: errors.length === 0,
        errors: [...new Set(errors)],
        invalidFields: [...new Set(invalidFields)],
        visibleInvalidFields: [...new Set(visibleInvalidFields)],
        payload
    };
}
function updateCrudFormState(options = {}) {
    const validation = validateCrudEmployeeForm(options);
    const saveBtn = document.getElementById('crud-save-btn');
    if (saveBtn) {
        if (crudFormMode === 'add' || options.showAll) {
            saveBtn.disabled = !validation.isValid;
        } else {
            const touchedInvalid = validation.visibleInvalidFields.length > 0;
            saveBtn.disabled = touchedInvalid;
        }
    }
    return validation;
}
async function saveEmployee(){
    clearCrudFormErrors();
    const id = document.getElementById('crud_id').value;
    const validation = updateCrudFormState({ showAll: true });
    if (!validation.isValid) {
        showCrudFormErrors(validation.errors, validation.invalidFields);
        return;
    }
    const payload = validation.payload;
    const method = id ? 'PUT'  : 'POST';
    const url    = id ? `/api/employee/${id}` : '/api/employee/add';
    try {
        const res = await fetch(url,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}).then(r=>r.json());
        if(res.success){
            bootstrap.Modal.getInstance(document.getElementById('crudEmployeeModal'))?.hide();
            loadEmployees();
        } else {
            showCrudFormErrors([res.error || 'Save failed']);
        }
    } catch(e){ showCrudFormErrors(['Network error: ' + e]); }
}
async function deleteEmployee(id){
    if(!confirm('Delete this employee?'))return;
    const res=await fetch(`/api/employee/${id}`,{method:'DELETE'}).then(r=>r.json());
    if(res.success)loadEmployees(); else alert('Error deleting');
}
 
// ═══════════════════════════════════════════════
//  FEATURE 1: EMAIL ALERT UI
// ═══════════════════════════════════════════════
async function loadAtRiskEmployees() {
    const container = document.getElementById('ai-recs-container'); if(!container) return;
    container.innerHTML = '<div class="text-center py-4 text-secondary small"><div class="spinner-border spinner-border-sm me-2"></div>Loading at-risk employees...</div>';
    try {
        const data = await fetch('/api/dashboard/at_risk_employees').then(r=>r.json());
        if (!data.length) {
            container.innerHTML = '<div class="text-center py-4 text-secondary small">No at-risk employees found.</div>';
            return;
        }
        const riskColor = r => r==='High' ? '#ef4444' : '#f59e0b';
        const riskBg    = r => r==='High' ? 'rgba(239,68,68,.08)' : 'rgba(245,158,11,.08)';
        const riskBorder= r => r==='High' ? 'rgba(239,68,68,.2)' : 'rgba(245,158,11,.2)';

        container.innerHTML = data.map(emp => `
            <div style="background:${riskBg(emp.risk)};border:1px solid ${riskBorder(emp.risk)};border-radius:12px;padding:1rem;margin-bottom:.75rem;">

                <!-- Header row -->
                <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:.6rem;">
                    <div>
                        <span style="font-weight:600;color:white;font-size:.9rem;">${emp.name}</span>
                        <span style="color:#94a3b8;font-size:.78rem;margin-left:.5rem;">— ${emp.dept} · ${emp.role||''}</span>
                    </div>
                    <div style="display:flex;align-items:center;gap:.5rem;">
                        <span class="status-badge ${emp.risk==='High'?'status-low':'status-avg'}">${emp.risk} Risk</span>
                        <button onclick="sendAlertEmail('${emp.name}','${emp.dept}','${emp.risk}',${emp.score})"
                            style="background:rgba(239,68,68,.12);border:1px solid rgba(239,68,68,.3);color:#f87171;font-size:.67rem;padding:2px 8px;border-radius:6px;cursor:pointer;white-space:nowrap;">
                            <i class="bi bi-envelope-fill me-1"></i>Alert HR
                        </button>
                    </div>
                </div>

                <!-- Metrics row -->
                <div style="display:flex;gap:1.2rem;margin-bottom:.65rem;flex-wrap:wrap;">
                    <div style="font-size:.75rem;color:#94a3b8;">
                        <i class="bi bi-speedometer2 me-1" style="color:${riskColor(emp.risk)};"></i>
                        Engagement: <strong style="color:${riskColor(emp.risk)};">${emp.score}</strong>
                    </div>
                    <div style="font-size:.75rem;color:#94a3b8;">
                        <i class="bi bi-calendar-x me-1" style="color:#f59e0b;"></i>
                        Absent: <strong style="color:white;">${emp.absent||0} days</strong>
                    </div>
                    <div style="font-size:.75rem;color:#94a3b8;">
                        <i class="bi bi-exclamation-circle me-1" style="color:#ef4444;"></i>
                        Missed Deadlines: <strong style="color:white;">${emp.missed}</strong>
                    </div>
                    <div style="font-size:.75rem;color:#94a3b8;">
                        <i class="bi bi-person-check me-1" style="color:#3b82f6;"></i>
                        Attendance: <strong style="color:white;">${emp.attendance}%</strong>
                    </div>
                </div>

                <!-- AI Tip -->
                <div style="background:rgba(0,0,0,.2);border-radius:8px;padding:.6rem .8rem;">
                    <div style="font-size:.67rem;color:#60a5fa;font-weight:700;text-transform:uppercase;letter-spacing:.05em;margin-bottom:.3rem;">
                         AI Recommendation
                    </div>
                    <div style="font-size:.78rem;color:#cbd5e1;line-height:1.55;">${emp.tips}</div>
                </div>

                <div id="alert-status-${emp.name.replace(/\s/g,'')}" style="display:none;margin-top:.4rem;"></div>
            </div>`).join('');

    } catch(e) {
        container.innerHTML = '<p class="text-secondary text-center small py-3">Failed to load recommendations.</p>';
    }
}
 
async function sendAlertEmail(empName, dept, risk, score) {
    const statusId = `alert-status-${empName.replace(/\s/g,'')}`;
    const el = document.getElementById(statusId); if(!el)return;
    el.style.display='block';
    el.innerHTML='<span style="font-size:.75rem;color:#94a3b8;">📧 Sending alert...</span>';
 
    try {
        const res = await fetch('/api/send_alert',{
            method:'POST', headers:{'Content-Type':'application/json'},
            body: JSON.stringify({employee_name:empName,department:dept,prediction:risk,metrics:{Engagement_Score:score,Absenteeism_Days:8,Missed_Deadlines:3}})
        }).then(r=>r.json());
 
        el.innerHTML=`<span style="font-size:.75rem;color:#10b981;"><i class="bi bi-check-circle-fill me-1"></i>Alert sent to ${res.to}</span>`;
        setTimeout(()=>el.style.display='none',4000);
    } catch(e){ el.innerHTML=`<span style="font-size:.75rem;color:#ef4444;">Failed: ${e}</span>`; }
}
 
async function runAutoAlerts() {
    const btn = document.getElementById('auto-alert-btn'); if(btn)btn.disabled=true;
    const resultEl = document.getElementById('auto-alert-result'); if(resultEl){resultEl.style.display='block';resultEl.innerHTML='<i class="bi bi-hourglass-split me-1"></i>Scanning all employees...';}
 
    try {
        const res = await fetch('/api/auto_alerts',{method:'POST'}).then(r=>r.json());
        if(resultEl) resultEl.innerHTML=`<i class="bi bi-check-circle-fill me-1"></i>${res.alerts_sent} alerts sent! ${res.results.map(r=>`${r.employee}→${r.email_to}`).join(', ')}`;
    } catch(e){ if(resultEl) resultEl.innerHTML=`<i class="bi bi-x-circle-fill me-1"></i>Error: ${e}`; }
 
    if(btn){ btn.disabled=false; setTimeout(()=>btn.disabled=false,3000); }
}
 
// ═══════════════════════════════════════════════
//  SECURITY, BULK, REPORTS (Existing)
// ═══════════════════════════════════════════════
function simulateLogin(){
    const username = (document.getElementById('sim-user')?.value || '').trim();
    const password = (document.getElementById('sim-pass')?.value || '').trim();
    const el       = document.getElementById('login-sim-result');

    if (!username || !password) {
        if (el) {
            el.style.cssText = 'display:block;background:rgba(239,68,68,.1);border:1px solid rgba(239,68,68,.25);border-radius:10px;padding:.7rem 1rem;font-size:.83rem;color:#f87171;';
            el.innerHTML = '<i class="bi bi-exclamation-circle-fill me-2"></i>Username and Password required.';
            setTimeout(() => el.style.display='none', 3000);
        }
        return;
    }

    if (el) {
        el.style.cssText = 'display:block;background:rgba(59,130,246,.08);border:1px solid rgba(59,130,246,.2);border-radius:10px;padding:.7rem 1rem;font-size:.83rem;color:#60a5fa;';
        el.innerHTML = '<i class="bi bi-arrow-repeat me-2"></i>Logging in...';
    }

    // Submit real login form to Flask
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = '/';

    const uField = document.createElement('input');
    uField.type = 'hidden'; uField.name = 'email'; uField.value = username;
    form.appendChild(uField);

    const pField = document.createElement('input');
    pField.type = 'hidden'; pField.name = 'password'; pField.value = password;
    form.appendChild(pField);

    document.body.appendChild(form);
    form.submit();
}

function quickFill(user, pass) {
    const uEl = document.getElementById('sim-user');
    const pEl = document.getElementById('sim-pass');
    if (uEl) uEl.value = user;
    if (pEl) pEl.value = pass;
}
 
function simulateBulk(){
    const prog=document.getElementById('bulk-progress'); if(!prog)return;
    prog.style.display='block';
    document.getElementById('bulk-tags').innerHTML='';
    let pct=0;
    const steps=['Loading CSV rows (5,000 records)...','Running ML predictions...','Calculating risk scores...','Generating charts...','Complete! ✓'];
    const iv=setInterval(()=>{
        pct=Math.min(100,pct+6);
        document.getElementById('bulk-bar').style.width=pct+'%';
        document.getElementById('bulk-status').textContent=steps[Math.floor(pct/22)]||'Complete! ✓';
        if(pct>=100){
            clearInterval(iv);
            document.getElementById('bulk-placeholder').style.display='none';
            document.getElementById('bulk-tags').innerHTML=`
                <span class="bulk-tag" style="background:rgba(16,185,129,.15);color:#10b981;border:1px solid rgba(16,185,129,.3);">✓ 2,841 High Performers</span>
                <span class="bulk-tag" style="background:rgba(245,158,11,.15);color:#f59e0b;border:1px solid rgba(245,158,11,.3);">✓ 1,536 Average</span>
                <span class="bulk-tag" style="background:rgba(239,68,68,.15);color:#ef4444;border:1px solid rgba(239,68,68,.3);">✓ 623 High Risk</span>
                <span class="bulk-tag" style="background:rgba(59,130,246,.15);color:#60a5fa;border:1px solid rgba(59,130,246,.3);">5,000 Total</span>`;
            renderBulkChart();
        }
    },80);
}
 
// ═══════════════════════════════════════════════
//  BULK UPLOAD — REAL FILE PROCESSING
// ═══════════════════════════════════════════════

function handleBulkDrop(event) {
    const file = event.dataTransfer.files[0];
    if (file) processBulkFile(file);
}

function handleBulkFile(input) {
    const file = input.files[0];
    if (file) processBulkFile(file);
    input.value = ''; // reset so same file can be re-uploaded
}

function resetBulkUploadUI() {
    const progress = document.getElementById('bulk-progress-section');
    const tags = document.getElementById('bulk-result-tags');
    const tableCard = document.getElementById('bulk-table-card');
    const tableBody = document.getElementById('bulk-table-body');
    const tableCount = document.getElementById('bulk-table-count');
    const emptyState = document.getElementById('bulk-empty-state');
    const chartLabel = document.getElementById('bulk-chart-label');
    const chartCanvas = document.getElementById('bulkChart');

    if (progress) progress.style.display = 'none';
    if (tags) tags.innerHTML = '';
    if (tableCard) tableCard.style.display = 'none';
    if (tableBody) tableBody.innerHTML = '';
    if (tableCount) tableCount.textContent = '';
    if (emptyState) emptyState.style.display = 'flex';
    if (chartLabel) chartLabel.textContent = 'Bulk Prediction Results';

    if (bulkChartInst) {
        bulkChartInst.destroy();
        bulkChartInst = null;
    }
    if (chartCanvas) {
        const ctx = chartCanvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, chartCanvas.width, chartCanvas.height);
        chartCanvas.style.visibility = 'hidden';
    }
}

async function processBulkFile(file) {
    // Validate type
    const allowed = ['csv','xlsx','xls'];
    const ext = file.name.split('.').pop().toLowerCase();
    if (!allowed.includes(ext)) {
        alert('Only .csv, .xlsx, .xls files are supported!');
        return;
    }

    // Show progress
    resetBulkUploadUI();
    document.getElementById('bulk-progress-section').style.display = 'block';
    document.getElementById('bulk-filename').textContent = file.name;

    const bar  = document.getElementById('bulk-bar');
    const stat = document.getElementById('bulk-status-text');

    bar.style.width  = '20%'; stat.textContent = 'Uploading file...';
    await new Promise(r => setTimeout(r, 300));
    bar.style.width  = '50%'; stat.textContent = 'Running ML predictions...';

    try {
        const formData = new FormData();
        formData.append('file', file);

        const res  = await fetch('/api/bulk_predict', { method:'POST', body: formData });
        const data = await res.json();

        bar.style.width  = '100%'; stat.textContent = 'Complete!';
        await new Promise(r => setTimeout(r, 400));
        document.getElementById('bulk-progress-section').style.display = 'none';

        if (data.error) { alert('Error: ' + data.error); return; }

        renderBulkResults(data);

    } catch(e) {
        stat.textContent = 'Error: ' + e;
        bar.style.width  = '100%';
        bar.style.background = '#ef4444';
    }
}

function renderBulkResults(data) {
    // Summary tags
    const tags = document.getElementById('bulk-result-tags');
    tags.innerHTML = `
        <div style="background:rgba(16,185,129,.1);border:1px solid rgba(16,185,129,.3);border-radius:10px;padding:.9rem;margin-bottom:.5rem;">
            <div style="font-size:.7rem;color:#10b981;font-weight:700;text-transform:uppercase;letter-spacing:.05em;margin-bottom:.5rem;">
                <i class="bi bi-check-circle-fill me-1"></i>Prediction Complete
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:.4rem;">
                <div style="font-size:.78rem;color:#94a3b8;">Total Employees</div>
                <div style="font-size:.78rem;color:white;font-weight:600;">${data.total.toLocaleString()}</div>
                <div style="font-size:.78rem;color:#10b981;">🟢 High Performers</div>
                <div style="font-size:.78rem;color:#10b981;font-weight:600;">${data.high.toLocaleString()} (${Math.round(data.high/data.total*100)}%)</div>
                <div style="font-size:.78rem;color:#f59e0b;">🟡 Average</div>
                <div style="font-size:.78rem;color:#f59e0b;font-weight:600;">${data.average.toLocaleString()} (${Math.round(data.average/data.total*100)}%)</div>
                <div style="font-size:.78rem;color:#ef4444;">🔴 Low Performers</div>
                <div style="font-size:.78rem;color:#ef4444;font-weight:600;">${data.low.toLocaleString()} (${Math.round(data.low/data.total*100)}%)</div>
            </div>
        </div>`;

    // Chart — department-wise stacked bar
    document.getElementById('bulk-empty-state').style.display = 'none';
    document.getElementById('bulk-chart-label').textContent = `Results — ${data.filename} (${data.total.toLocaleString()} employees)`;
    document.getElementById('bulkChart').style.visibility = 'visible';

    const depts  = Object.keys(data.dept_stats);
    const highs  = depts.map(d => data.dept_stats[d].High    || 0);
    const avgs   = depts.map(d => data.dept_stats[d].Average || 0);
    const lows   = depts.map(d => data.dept_stats[d].Low     || 0);

    const ctx = document.getElementById('bulkChart').getContext('2d');
    if (bulkChartInst) bulkChartInst.destroy();
    bulkChartInst = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: depts,
            datasets: [
                { label:'High',    data:highs, backgroundColor:'#10b981', borderRadius:3, stack:'a' },
                { label:'Average', data:avgs,  backgroundColor:'#f59e0b', borderRadius:3, stack:'a' },
                { label:'Low',     data:lows,  backgroundColor:'#ef4444', borderRadius:3, stack:'a' },
            ]
        },
        options: {
            responsive:true, maintainAspectRatio:false,
            scales: {
                x: { stacked:true, grid:{display:false}, ticks:{color:'#94a3b8',font:{size:10}} },
                y: { stacked:true, grid:{color:'rgba(255,255,255,.05)'}, ticks:{color:'#94a3b8'} }
            },
            plugins: { legend:{ labels:{color:'#cbd5e1',font:{size:11}} } }
        }
    });

    // Table
    const tbody = document.getElementById('bulk-table-body');
    const bc = p => p==='High'?'status-high':p==='Low'?'status-low':'status-avg';
    tbody.innerHTML = data.results.map(r => `
        <tr>
            <td style="font-weight:500;">${r.Employee_Name}</td>
            <td>${r.Department}</td>
            <td class="text-secondary">${r.Job_Role}</td>
            <td>${r.Engagement_Score}%</td>
            <td><span class="status-badge ${bc(r.Prediction)}">${r.Prediction}</span></td>
            <td class="text-secondary">${r.Confidence}</td>
        </tr>`).join('');

    document.getElementById('bulk-table-count').textContent =
        `Showing ${data.results.length} of ${data.total.toLocaleString()} employees`;
    document.getElementById('bulk-table-card').style.display = 'block';
}

function renderBulkChart(){
    // Legacy — kept for compatibility
}

function fakeExport(type){
    const el=document.getElementById('export-toast'); if(!el)return;
    el.innerHTML=`<i class="bi bi-download me-2"></i><strong>${type}</strong> — download started`;
    el.style.display='block';
    setTimeout(()=>el.style.display='none',3000);
}
function updateFilterPreview(){
    const d=document.getElementById('filter-date')?.value,dept=document.getElementById('filter-dept')?.value,t=document.getElementById('filter-tier')?.value;
    const counts={'Last 30 Days':412,'Last 6 Months':2431,'Last 1 Year':5000,'All Time':5000};
    const el=document.getElementById('filter-preview'); if(el)el.textContent=`Showing ${(counts[d]||5000).toLocaleString()} records — ${d} — ${dept} — ${t}`;
}
async function startRetrain(){
    const sec    = document.getElementById('retrain-section');
    const btn    = document.getElementById('retrain-btn');
    const result = document.getElementById('retrain-result');
    if (!sec) return;

    sec.style.display    = 'block';
    result.style.display = 'none';
    btn.disabled         = true;
    btn.innerHTML        = '<span class="spinner-border spinner-border-sm me-2"></span>Retraining...';

    const bar    = document.getElementById('retrain-bar');
    const status = document.getElementById('retrain-status');

    const steps = [
        'Loading new employee records...',
        'Feature engineering & preprocessing...',
        'Training Random Forest classifier...',
        'Training LightGBM model...',
        'Training CatBoost model...',
        'Cross-validating on test set...',
        'Comparing model performances...',
        'Saving best model checkpoint...',
        '✅ Retraining complete!'
    ];

    // Animate progress
    let pct = 0;
    const iv = setInterval(() => {
        pct = Math.min(95, pct + (Math.random() * 8 + 3));
        bar.style.width = pct + '%';
        status.textContent = steps[Math.floor(pct / 13)] || steps[steps.length - 2];
    }, 300);

    try {
        const data = await fetch('/api/retrain', { method: 'POST' }).then(r => r.json());

        clearInterval(iv);
        bar.style.width    = '100%';
        status.textContent = '✅ Retraining complete!';

        // Show result card
        const delta    = data.delta || '+0%';
        const deltaEl  = document.getElementById('retrain-delta');
        if (deltaEl) {
            deltaEl.textContent = delta;
            deltaEl.style.color = delta.startsWith('+') ? '#10b981' : '#ef4444';
        }
        const setEl = (id, val) => { const el=document.getElementById(id); if(el) el.textContent=val; };
        setEl('retrain-acc',     data.accuracy + '%');
        setEl('retrain-records', (data.records_used||0).toLocaleString() + ' records');
        setEl('retrain-date',    data.date || 'Just now');
        // Update algorithm label
        const algoEl = document.getElementById('retrain-algo-label');
        if (algoEl && data.algorithms) algoEl.textContent = data.algorithms;

        setTimeout(() => {
            result.style.display = 'block';
            btn.disabled         = false;
            btn.innerHTML        = '<i class="bi bi-arrow-repeat me-2"></i>Retrain ML Model';
            // Update last retrained time dynamically
            const timeEl = document.getElementById('last-retrain-time');
            if (timeEl) timeEl.textContent = 'Just now';
            // Start ticking time
            let mins = 0;
            const ticker = setInterval(() => {
                mins++;
                if (!document.getElementById('last-retrain-time')) { clearInterval(ticker); return; }
                document.getElementById('last-retrain-time').textContent =
                    mins < 60 ? mins + ' minute' + (mins>1?'s':'') + ' ago'
                    : Math.floor(mins/60) + ' hour' + (Math.floor(mins/60)>1?'s':'') + ' ago';
            }, 60000);
        }, 500);

    } catch(e) {
        clearInterval(iv);
        status.textContent = 'Error: ' + e;
        btn.disabled       = false;
        btn.innerHTML      = '<i class="bi bi-arrow-repeat me-2"></i>Retrain ML Model';
    }
}
async function saveEmailSchedule() {
    const btn  = document.getElementById('sched-save-btn');
    const role = document.body.dataset.role || '';

    // Check role
    if (role === 'employee') {
        showSchedMsg('Only HR Managers and Admins can save email schedules.', 'error');
        return;
    }

    const freq       = document.getElementById('sched-frequency')?.value || 'weekly';
    const recipients = document.getElementById('sched-recipients')?.value || '';
    const includes   = [];
    if (document.getElementById('sched-atrisk')?.checked)      includes.push('At-Risk employee list');
    if (document.getElementById('sched-airecs')?.checked)      includes.push('AI recommendations');
    if (document.getElementById('sched-deptsummary')?.checked) includes.push('Department performance summary');
    if (document.getElementById('sched-trends')?.checked)      includes.push('Monthly trend charts');

    if (!recipients.trim()) {
        showSchedMsg('Please enter at least one recipient email.', 'error');
        return;
    }

    btn.disabled    = true;
    btn.innerHTML   = '<span class="spinner-border spinner-border-sm me-2"></span>Saving...';

    try {
        const res = await fetch('/api/save_email_schedule', {
            method:  'POST',
            headers: {'Content-Type':'application/json'},
            body:    JSON.stringify({ frequency:freq, recipients, includes })
        }).then(r => r.json());

        if (res.success) {
            showSchedMsg(res.message, 'success');
            // Show saved info
            const info = document.getElementById('sched-saved-info');
            const txt  = document.getElementById('sched-saved-text');
            if (info && txt) {
                txt.innerHTML = `
                    <span style="color:white;">Frequency:</span> ${res.freq_label}<br>
                    <span style="color:white;">Recipients:</span> ${res.recipients.join(', ')}<br>
                    <span style="color:white;">Includes:</span> ${res.includes}<br>
                    <span style="color:white;">Saved at:</span> ${res.saved_at}`;
                info.style.display = 'block';
            }
        } else {
            showSchedMsg(res.error || 'Failed to save schedule.', 'error');
        }
    } catch(e) {
        showSchedMsg('Network error: ' + e, 'error');
    }

    btn.disabled  = false;
    btn.innerHTML = '<i class="bi bi-send-fill me-2"></i>Save Email Schedule';
}

function showSchedMsg(msg, type) {
    const el = document.getElementById('email-toast-msg');
    if (!el) return;
    const isErr = type === 'error';
    el.style.display    = 'block';
    el.style.background = isErr ? 'rgba(239,68,68,.1)'    : 'rgba(16,185,129,.1)';
    el.style.border     = isErr ? '1px solid rgba(239,68,68,.25)' : '1px solid rgba(16,185,129,.25)';
    el.style.color      = isErr ? '#f87171' : '#34d399';
    el.style.borderRadius = '10px';
    el.style.padding    = '.65rem .9rem';
    el.innerHTML = `<i class="bi bi-${isErr?'exclamation-circle-fill':'check-circle-fill'} me-2"></i>${msg}`;
    if (!isErr) setTimeout(() => el.style.display = 'none', 5000);
}

// Load existing schedule when actions view opens
async function loadEmailSchedule() {
    try {
        const data = await fetch('/api/get_email_schedule').then(r=>r.json());
        if (data.frequency) {
            const freqEl = document.getElementById('sched-frequency');
            const recEl  = document.getElementById('sched-recipients');
            if (freqEl) freqEl.value = data.frequency;
            if (recEl && data.recipients) recEl.value = data.recipients.join(', ');
        }
    } catch(e) {}
}
// ─────────────────────────────────────────────
//  PENDING USERS — Admin Approve / Reject
// ─────────────────────────────────────────────
function loadPendingUsers() {
    const panel = document.getElementById('pendingUsersList');
    const badge = document.getElementById('pendingBadge');
    if (!panel) return;

    fetch('/api/admin/pending_users')
        .then(r => r.json())
        .then(data => {
            if (!Array.isArray(data) || data.length === 0) {
                panel.innerHTML = '<div class="text-secondary small py-2"><i class="bi bi-check-circle me-2" style="color:#10b981;"></i>No pending registrations.</div>';
                if (badge) badge.style.display = 'none';
                return;
            }
            if (badge) { badge.textContent = data.length + ' pending'; badge.style.display = 'inline'; }
            panel.innerHTML = data.map(u => `
                <div class="d-flex align-items-center justify-content-between py-2"
                     style="border-bottom:1px solid rgba(255,255,255,.06);" id="prow-${btoa(u.email)}">
                    <div>
                        <div class="fw-600 text-white small">${u.full_name}</div>
                        <div class="text-secondary" style="font-size:.78rem;">${u.email}</div>
                    </div>
                    <div class="d-flex gap-2">
                        <button class="btn btn-sm" style="background:rgba(16,185,129,.15);color:#10b981;border:1px solid rgba(16,185,129,.3);border-radius:8px;font-size:.75rem;"
                            onclick="approveUser('${u.email}')">
                            <i class="bi bi-check-lg me-1"></i>Approve
                        </button>
                        <button class="btn btn-sm" style="background:rgba(239,68,68,.1);color:#ef4444;border:1px solid rgba(239,68,68,.25);border-radius:8px;font-size:.75rem;"
                            onclick="rejectUser('${u.email}')">
                            <i class="bi bi-x-lg me-1"></i>Reject
                        </button>
                    </div>
                </div>
            `).join('');
        })
        .catch(() => {
            panel.innerHTML = '<div class="text-secondary small py-2"><i class="bi bi-check-circle me-2" style="color:#10b981;"></i>No pending registrations at this time.</div>';
            if (badge) badge.style.display = 'none';
        });
}

function approveUser(email) {
    fetch('/api/admin/approve_user', {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({email})
    })
    .then(r => r.json())
    .then(data => {
        showToast(data.message || 'User approved!', 'success');
        loadPendingUsers();
    });
}

function rejectUser(email) {
    if (!confirm('Reject this registration request?')) return;
    fetch('/api/admin/reject_user', {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({email})
    })
    .then(r => r.json())
    .then(data => {
        showToast(data.message || 'User rejected.', 'warn');
        loadPendingUsers();
    });
}

function showToast(msg, type) {
    let toast = document.getElementById('globalToast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'globalToast';
        toast.style.cssText = 'position:fixed;bottom:2rem;right:2rem;z-index:9999;padding:.75rem 1.2rem;border-radius:12px;font-size:.85rem;font-weight:500;transition:all .3s;max-width:320px;';
        document.body.appendChild(toast);
    }
    toast.style.background = type === 'success' ? 'rgba(16,185,129,.9)' : 'rgba(245,158,11,.9)';
    toast.style.color = 'white';
    toast.textContent = msg;
    toast.style.display = 'block';
    setTimeout(() => { toast.style.display = 'none'; }, 3500);
}

// Load pending users when Security view is opened
const _origSwitchView = typeof switchView === 'function' ? switchView : null;
document.addEventListener('DOMContentLoaded', () => {
    // Auto load pending users on page load (admin only)
    loadPendingUsers();
});
// ── Role-based UI control ──
function applyRoleUI() {
    const role = document.body.dataset.role || 'employee';

    // Employee role — hide Add, Edit, Delete buttons
    if (role === 'employee') {
        // Hide Add Employee button
        document.querySelectorAll('[onclick="openAddModal()"]').forEach(el => el.style.display='none');
        // Hide Edit + Delete buttons in table (they get re-rendered, so we patch renderTable)
    }

    // HR Manager — hide Delete button, hide Retrain
    if (role === 'hr_manager') {
        // Retrain button — hide
        const retrainBtn = document.getElementById('retrain-btn');
        if (retrainBtn) retrainBtn.style.display = 'none';
    }
}

// Patch renderTable to apply role restrictions on buttons
const _origRenderTable = typeof renderTable === 'function' ? renderTable : null;



function updateReportPreview(){
    const date = document.getElementById('rpt-date')?.value || 'All Time';
    const dept = document.getElementById('rpt-dept')?.value || '';
    const tier = document.getElementById('rpt-tier')?.value || '';

    const deptLabel = dept || 'All Departments';
    const tierLabel = tier === 'High' ? 'High Performers' : tier === 'Low' ? 'At Risk' : tier === 'Average' ? 'Average' : 'All';

    // Update preview text
    const el = document.getElementById('rpt-preview');
    if (el) el.textContent = `Showing filtered: ${date} — ${deptLabel} — ${tierLabel}`;

    // Update export button URLs with filter params
    const params = new URLSearchParams();
    if (dept) params.set('dept', dept);
    if (tier) params.set('perf', tier);
    params.set('date', date);
    const qs = params.toString() ? '?' + params.toString() : '';

    const csvBtn  = document.getElementById('btn-export-csv');
    const predBtn = document.getElementById('btn-export-pred');
    const riskBtn = document.getElementById('btn-export-risk');
    const deptBtn = document.getElementById('btn-export-dept');

    if (csvBtn)  csvBtn.href  = '/api/export/csv'              + qs;
    if (predBtn) predBtn.href = '/api/export/predictions_xlsx'  + qs;
    if (riskBtn) riskBtn.href = '/api/export/atrisk_csv'        + qs;
    if (deptBtn) deptBtn.href = '/api/export/dept_summary_xlsx' + qs;
}
