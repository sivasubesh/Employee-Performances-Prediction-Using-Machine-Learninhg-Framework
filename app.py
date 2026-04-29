from flask import Flask, request, jsonify, render_template, redirect, url_for, session, send_from_directory
from datetime import timedelta
import joblib
import pandas as pd
import numpy as np
import os
import importlib.util
import re
import pymysql
import pymysql.cursors

# ── MySQL Config ──
DB_CONFIG = {
    'host':     os.getenv('DB_HOST', 'localhost'),
    'port':     int(os.getenv('DB_PORT', '3306')),
    'user':     os.getenv('DB_USER', 'root'),
    'password': os.getenv('DB_PASSWORD', '1234'),
    'database': os.getenv('DB_NAME', 'talent_ai'),
    'charset':  'utf8mb4',
    'cursorclass': pymysql.cursors.DictCursor,
    'autocommit': False,
}

_db_available = True

def get_db():
    """Get database connection with health check."""
    global _db_available
    try:
        conn = pymysql.connect(**DB_CONFIG)
        _db_available = True
        return conn
    except Exception as e:
        _db_available = False
        raise


def ensure_users_table():
    """Ensure the users table exists in MySQL before authentication operations."""
    db = None
    try:
        db = get_db()
        cur = db.cursor()
        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                username VARCHAR(255) NOT NULL UNIQUE,
                password VARCHAR(255) NOT NULL,
                role VARCHAR(100) NOT NULL DEFAULT 'employee',
                name VARCHAR(255) NOT NULL,
                email VARCHAR(255) NOT NULL,
                department VARCHAR(100),
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
            ) CHARACTER SET utf8mb4
            """
        )
        db.commit()
        print("[OK] Users table ensured")
    except Exception as e:
        print(f"[ERROR] Failed to ensure users table: {type(e).__name__}: {e}")
        import traceback
        traceback.print_exc()
        raise
    finally:
        if db:
            try:
                db.close()
            except:
                pass
 
app = Flask(__name__)
app.secret_key = 'talent_ai_enterprise_2024_xK9mP3r'
app.permanent_session_lifetime = timedelta(hours=8)
 
# ─────────────────────────────────────────────
#  USERS & RBAC
# ─────────────────────────────────────────────
USERS_DB = {
    "admin":      {"email": "admin@company.com",     "password": "admin123",   "role": "admin",      "name": "Admin User"},
    "hr_manager": {"email": "hr@company.com",        "password": "hr123",      "role": "hr_manager", "name": "HR Manager"},
    "employee1":  {"email": "employee@company.com",  "password": "emp123",     "role": "employee",   "name": "Employee User"},
}
 
ROLE_PERMISSIONS = {
    "admin":      ["dashboard","predict","employees","reports","retrain","bulk","actions","manage_users"],
    "hr_manager": ["dashboard","predict","employees","reports","bulk","actions"],
    "employee":   ["own_profile"]
}
 
def login_required(f):
    from functools import wraps
    @wraps(f)
    def decorated(*args, **kwargs):
        if 'user' not in session:
            return redirect(url_for('login'))
        return f(*args, **kwargs)
    return decorated

def role_required(*allowed_roles):
    """Decorator to restrict route to specific roles."""
    from functools import wraps
    def decorator(f):
        @wraps(f)
        def decorated(*args, **kwargs):
            if 'user' not in session:
                return redirect(url_for('login'))
            if session.get('role') not in allowed_roles:
                return jsonify({'error': 'Access denied. Insufficient permissions.'}), 403
            return f(*args, **kwargs)
        return decorated
    return decorator

def build_excel_download(dataframe, sheet_name, base_name):
    """Return an Excel download when openpyxl is available, otherwise fall back to CSV."""
    from io import BytesIO, StringIO
    from flask import Response, send_file

    try:
        if importlib.util.find_spec('openpyxl') is None:
            raise ModuleNotFoundError('openpyxl is not installed')
        output = BytesIO()
        with pd.ExcelWriter(output, engine='openpyxl') as writer:
            dataframe.to_excel(writer, index=False, sheet_name=sheet_name)
        output.seek(0)
        return send_file(
            output,
            as_attachment=True,
            download_name=f'{base_name}.xlsx',
            mimetype='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        )
    except ModuleNotFoundError:
        csv_output = StringIO()
        dataframe.to_csv(csv_output, index=False)
        return Response(
            csv_output.getvalue(),
            mimetype='text/csv',
            headers={'Content-Disposition': f'attachment; filename={base_name}.csv'}
        )

def calculate_employee_performance(row):
    """Return a consistent employee score and label across dashboard and detail views."""
    engagement = float(row.get("Engagement_Score", 50) or 0)
    job_satisfaction = float(row.get("Job_Satisfaction", 3) or 0)
    project_rating = float(row.get("Average_Project_Rating", 3) or 0)
    work_hours = float(row.get("Work_Hours", 8) or 0)
    missed_deadlines = float(row.get("Missed_Deadlines", 0) or 0)
    certifications = float(row.get("Certifications_Count", row.get("Certifications", 1)) or 0)
    absent_days = float(row.get("Absenteeism_Days", row.get("Absent_Days", 0)) or 0)
    training_periods = float(row.get("Training_Times_Last_Year", row.get("Training_Periods", 1)) or 0)

    working_days = max(0, 30 - absent_days)
    score = round(
        (engagement / 100) * 30 +
        (job_satisfaction / 5) * 15 +
        (project_rating / 5) * 20 +
        (min(work_hours, 10) / 10) * 10 +
        ((2 - min(max(missed_deadlines, 0), 2)) / 2) * 10 +
        (min(max(certifications, 1), 10) / 10) * 5 +
        (min(max(training_periods, 1), 12) / 12) * 5 +
        (working_days / 30) * 5
    )
    score = int(max(0, min(100, score)))

    label = 'Low'
    if score >= 71:
        label = 'High'
    elif score >= 41:
        label = 'Average'

    return score, label
 
# ─────────────────────────────────────────────
#  LOAD ML MODEL + DATA
# ─────────────────────────────────────────────
model        = None
label_encoder = None
model_columns = None
df_history    = pd.DataFrame()
 
try:
    BASE_DIR      = os.path.dirname(os.path.abspath(__file__))
    model         = joblib.load(os.path.join(BASE_DIR, "employee_model.pkl"))
    label_encoder = joblib.load(os.path.join(BASE_DIR, "label_encoder.pkl"))
    model_columns = joblib.load(os.path.join(BASE_DIR, "model_columns.pkl"))
    # Load from SQLite DB first, fallback to CSV
    # Load from MySQL DB
    try:
        _db = get_db()
        with _db.cursor() as cur:
            cur.execute("SELECT * FROM employees")
            df_history = pd.DataFrame(cur.fetchall())
        _db.close()
        print(f"[OK] Loaded {len(df_history)} employees from MySQL DB")
    except Exception as db_err:
        print(f"[WARN] MySQL unavailable ({db_err}). Using CSV data instead.")
        csv_10k = os.path.join(BASE_DIR, 'employee_data_10000.csv')
        csv_5k  = os.path.join(BASE_DIR, 'employee_data_5000.csv')
        if os.path.exists(csv_10k):
            df_history = pd.read_csv(csv_10k)
        elif os.path.exists(csv_5k):
            df_history = pd.read_csv(csv_5k)
        else:
            raise FileNotFoundError(f"No data found in {BASE_DIR}")
        print(f"[OK] Loaded {len(df_history)} employees from CSV fallback")
 
    # ── Data Cleaning ──
    renames = {
        'Absent_Days':       'Absenteeism_Days',
        'Training_Periods':  'Training_Times_Last_Year',
        'Recently_Promoted': 'Years_Since_Last_Promotion'
    }
    for old, new in renames.items():
        if old in df_history.columns:
            df_history.rename(columns={old: new}, inplace=True)

    # Ensure numeric columns are strictly numeric types (prevents TypeError with strings)
    num_cols = ['Age', 'Years_in_Current_Role', 'Certifications_Count', 'Monthly_Income', 
                'Absenteeism_Days', 'Missed_Deadlines', 'Engagement_Score', 'Average_Project_Rating', 
                'Years_Since_Last_Promotion', 'Work_Hours', 'Years_at_Company', 'Training_Times_Last_Year']
    for col in num_cols:
        if col in df_history.columns:
            df_history[col] = pd.to_numeric(df_history[col], errors='coerce')
 
    import random
    # Only model-trained Job Role values (must match training data exactly)
    role_map = {
        'marketing':   ['Marketing Executive', 'Marketing Manager'],
        'hr':          ['HR Manager', 'HR Executive'],
        'engineering': ['Software Engineer', 'Senior Developer', 'Tech Lead'],
        'finance':     ['Financial Analyst'],
        'sales':       ['Sales Executive', 'Sales Manager'],
        'support':     ['Support Executive', 'Support Lead']
    }
    def assign_role(dept):
        if not isinstance(dept, str): return "Software Engineer"
        d = dept.lower()
        for key in role_map:
            if key in d: return random.choice(role_map[key])
        return "Software Engineer"
 
    if 'Job_Role' not in df_history.columns:
        df_history['Job_Role'] = df_history['Department'].apply(assign_role)
    if 'Years_at_Company' not in df_history.columns:
        df_history['Years_at_Company'] = df_history.get('Years_in_Current_Role', pd.Series([2]*len(df_history))) + np.random.randint(0,5,size=len(df_history))
    if 'Marital_Status' not in df_history.columns:
        df_history['Marital_Status'] = np.random.choice(['Single','Married','Divorced'], size=len(df_history))
    if 'Work_Hours' not in df_history.columns:
        df_history['Work_Hours'] = np.round(np.random.normal(8.0, 0.5, size=len(df_history)), 1)
 
    print("[OK] Models and dataset loaded OK")
except Exception as e:
    print(f"[WARN] Model/data load error: {e}")
    print("   Running in DEMO mode with mock data")
 
# ─────────────────────────────────────────────
#  DEPARTMENT → ROLE PERMISSION MAPPING
# ─────────────────────────────────────────────
DEPT_ROLE_MAP = {
    "HR":               "hr_manager",
    "Engineering":      "employee",
    "Sales":            "employee",
    "Finance":          "employee",
    "Marketing":        "employee",
    "Customer Support": "employee"
}

# ─────────────────────────────────────────────
#  AUTH ROUTES
# ─────────────────────────────────────────────
@app.route("/", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        email = request.form.get("email", "").strip()
        password = request.form.get("password", "").strip()
        
        if "@" not in email:
            session["login_error"] = "Please enter a valid email address."
            return redirect(url_for('login'))
        
        # Query user from database by email
        try:
            db = get_db()
            cur = db.cursor()
            cur.execute('SELECT password, role, name, username FROM users WHERE email=%s', (email,))
            user_row = cur.fetchone()
            db.close()
            if user_row and user_row['password'] == password:
                session.permanent = True
                session['user'] = user_row['username']
                session['role'] = user_row['role']
                session['name'] = user_row['name']
                return redirect(url_for('dashboard'))
        except Exception as e:
            print(f"[WARN] Database login error: {e}")
            # Fallback to USERS_DB if DB fails - search by email
            for user_key, user_data in USERS_DB.items():
                if user_data.get('email') == email and user_data.get('password') == password:
                    session.permanent = True
                    session['user'] = user_key
                    session['role'] = user_data['role']
                    session['name'] = user_data['name']
                    return redirect(url_for('dashboard'))

        session["login_error"] = "Invalid email or password. Please try again."
        return redirect(url_for('login'))

    if 'user' in session:
        return redirect(url_for('dashboard'))
    login_error = session.pop("login_error", None)
    return render_template('login.html', error=login_error)

@app.route("/dashboard")
@login_required
def dashboard():
    return render_template('index.html',
        user_name=session.get('name','User'),
        user_role=session.get('role','employee'),
        permissions=ROLE_PERMISSIONS.get(session.get('role','employee'),[])
    )
 
@app.route("/logout")
def logout():
    session.clear()
    return redirect(url_for('login'))
 
# ─────────────────────────────────────────────
#  PREDICT
# ─────────────────────────────────────────────
@app.route("/predict", methods=["POST"])
@login_required
def predict():
    if model is None:
        # Demo mode prediction
        data = request.json
        eng  = float(data.get('Engagement_Score', 50))
        mis  = int(data.get('Missed_Deadlines', 0))
        score = eng - (mis * 8)
        label = 'High' if score > 65 else 'Low' if score < 30 else 'Average'
        return jsonify({
            "prediction": label,
            "confidence": f"{min(95, max(55, score)):.1f}%",
            "recommendations": get_ai_recommendations(label, data)
        })
 
    data = request.json
    try:
        input_df = pd.DataFrame([data])
        input_df = pd.get_dummies(input_df)
        input_df = input_df.reindex(columns=model_columns, fill_value=0)
        prediction = model.predict(input_df)
        predicted_label = label_encoder.inverse_transform(prediction)[0]
 
        try:
            probs      = model.predict_proba(input_df)
            raw_conf   = float(np.max(probs))
            ll = predicted_label.strip().lower()
            confidence = (80 + raw_conf*20) if ll=='high' else (55 + raw_conf*25) if ll in ['average','medium'] else (50 + raw_conf*30)
            confidence = min(max(confidence, 0), 100)
            conf_str   = f"{confidence:.1f}%"
        except:
            conf_str = "N/A"
 
        return jsonify({
            "prediction": predicted_label,
            "confidence": conf_str,
            "recommendations": get_ai_recommendations(predicted_label, data)
        })
    except Exception as e:
        import traceback; traceback.print_exc()
        return jsonify({"error": str(e)}), 400
 
def get_ai_recommendations(label, data):
    tips = {
        "High":    ["Nominate for leadership development program","Assign stretch projects to maintain engagement","Recognize achievements in next team meeting"],
        "Average": ["Schedule bi-weekly 1-on-1 check-ins","Enroll in relevant upskilling program","Review workload balance with manager"],
        "Low":     ["Immediate 1-on-1 meeting required","Evaluate training needs urgently","Consider structured PIP if no improvement in 30 days"]
    }
    extra = []
    if int(data.get('Missed_Deadlines', 0)) > 3:
        extra.append("Missed deadlines pattern — review task management skills")
    if float(data.get('Engagement_Score', 50)) < 40:
        extra.append("Very low engagement — consider role change discussion")
    if int(data.get('Absenteeism_Days', 0)) > 10:
        extra.append("High absenteeism — check for personal or health issues")
    return tips.get(label, tips["Average"]) + extra
 
# ─────────────────────────────────────────────
#  EMPLOYEE APIs
# ─────────────────────────────────────────────
@app.route('/api/employees')
@login_required
def get_employees():
    page     = int(request.args.get('page', 1))
    per_page = int(request.args.get('per_page', 100))
    search   = request.args.get('search', '').lower()
    dept     = request.args.get('dept', '')
    perf     = request.args.get('perf', '')

    # Use real data if available, else mock
    if df_history.empty:
        data = _mock_employees(10000)
    else:
        data = []
        for i, row in df_history.iterrows():
            r = row.fillna(0).to_dict()
            # Use actual Performance_Label from CSV
            perf_label = str(r.get("Performance_Label", "Average")).strip()
            if perf_label not in ["High", "Average", "Low"]:
                perf_label = "Average"
            data.append({
                "Employee_ID":       int(r.get("Employee_ID", i+1)),
                "Employee_Name":     str(r.get("Employee_Name", f"Employee {i+1}")),
                "Department":        str(r.get("Department", "Unknown")),
                "Job_Role":          str(r.get("Job_Role", "Unknown")),
                "Age":               int(r.get("Age", 30)),
                "Engagement_Score":  round(float(r.get("Engagement_Score", 50)), 1),
                "Performance_Label": perf_label
            })

    if search:
        data = [e for e in data if search in e['Employee_Name'].lower()
                or search in e['Department'].lower()
                or search in str(e['Employee_ID'])]
    if dept:
        data = [e for e in data if e['Department'] == dept]
    if perf:
        data = [e for e in data if e['Performance_Label'] == perf]

    total = len(data)
    start = (page-1)*per_page
    return jsonify({"data": data[start:start+per_page], "total": total, "page": page, "pages": (total+per_page-1)//per_page})
 
def _mock_employees(n=10000):
    import random
    depts  = ['Engineering','Sales','HR','Finance','Marketing','Customer Support']
    roles  = {
        'Engineering':      ['Software Engineer','Senior Developer','DevOps Engineer','Data Scientist'],
        'Sales':            ['Sales Executive','Sales Manager','Account Manager'],
        'HR':               ['HR Manager','Recruiter','HR Coordinator'],
        'Finance':          ['Financial Analyst','Accountant','Finance Manager'],
        'Marketing':        ['Marketing Analyst','Content Strategist','Brand Manager'],
        'Customer Support': ['Support Executive','Support Lead','Customer Success Manager']
    }
    labels   = ['High','Average','Low']
    weights  = [0.08, 0.28, 0.64]
    fnames   = ['Priya','Arun','Lakshmi','Kiran','Divya','Suresh','Anitha','Vijay','Meena','Ravi',
                'Deepa','Sathish','Kavitha','Murugan','Nithya','Ramesh','Geetha','Senthil','Preethi',
                'Bharath','Arjun','Karthik','Rajesh','Balaji','Dinesh','Harish','Naveen','Vivek',
                'Surya','Vinoth','Prabhu','Tamilselvan','Saravanan','Balamurugan','Chandran','Selvam',
                'Kumaran','Maran','Sekar','Shankar','Ganesh','Mohan','Rajan','Siva','Venkat']
    lnames   = ['Kumar','Raj','Nathan','Pandi','Babu','Moorthy','Doss','Pillai','Murugan','Rajan',
                'Krishnan','Selvam','Pandian','Shankar','Venkat','Naidu','Iyer','Nair','Reddy',
                'Subramaniam','Arumugam','Palanisamy','Muthukumar','Annamalai','Manikandan',
                'Jayaraman','Balasubramanian','Chandrasekaran','Duraisamy','Venkatesan']
    emps = []
    random.seed(42)
    for i in range(n):
        d     = depts[i % len(depts)]
        perf  = random.choices(labels, weights=weights)[0]
        eng   = round(random.uniform(75,99) if perf=='High' else random.uniform(50,74) if perf=='Average' else random.uniform(40,54), 1)
        emps.append({
            "Employee_ID":       1000 + i,
            "Employee_Name":     f"{random.choice(fnames)} {random.choice(lnames)}",
            "Department":        d,
            "Job_Role":          random.choice(roles[d]),
            "Age":               random.randint(22, 59),
            "Engagement_Score":  eng,
            "Performance_Label": perf
        })
    return emps
 
@app.route('/api/employee/<employee_id>')
@login_required
def get_employee_detail(employee_id):
    try:
        employee_id = str(int(employee_id))
        if not df_history.empty and 'Employee_ID' in df_history.columns:
            matches = df_history[df_history['Employee_ID'] == int(employee_id)]
            if matches.empty:
                return jsonify({'error': 'Employee not found'}), 404
            row = matches.iloc[0].fillna(0).to_dict()
        else:
            demo_employees = {
                '1': {
                    'Employee_ID': 1,
                    'Employee_Name': 'Meena Krishnan',
                    'Age': 38,
                    'Marital_Status': 'Married',
                    'Department': 'Engineering',
                    'Job_Role': 'Tech Lead',
                    'Years_at_Company': 8,
                    'Years_in_Current_Role': 3,
                    'Years_Since_Last_Promotion': 2,
                    'Training_Times_Last_Year': 4,
                    'Monthly_Income': 185000,
                    'Absenteeism_Days': 1,
                    'Missed_Deadlines': 0,
                    'Engagement_Score': 96,
                    'Job_Satisfaction': 5,
                    'Average_Project_Rating': 4.9,
                    'Performance_Label': 'High',
                    'Performance_Score': 97,
                    'Work_Hours': 9
                },
                '2': {
                    'Employee_ID': 2,
                    'Employee_Name': 'Lakshmi Devi',
                    'Age': 35,
                    'Marital_Status': 'Married',
                    'Department': 'HR',
                    'Job_Role': 'HR Manager',
                    'Years_at_Company': 7,
                    'Years_in_Current_Role': 4,
                    'Years_Since_Last_Promotion': 2,
                    'Training_Times_Last_Year': 5,
                    'Monthly_Income': 145000,
                    'Absenteeism_Days': 2,
                    'Missed_Deadlines': 0,
                    'Engagement_Score': 94,
                    'Job_Satisfaction': 5,
                    'Average_Project_Rating': 4.8,
                    'Performance_Label': 'High',
                    'Performance_Score': 95,
                    'Work_Hours': 8
                },
                '3': {
                    'Employee_ID': 3,
                    'Employee_Name': 'Divya Nair',
                    'Age': 33,
                    'Marital_Status': 'Single',
                    'Department': 'Engineering',
                    'Job_Role': 'Senior Developer',
                    'Years_at_Company': 6,
                    'Years_in_Current_Role': 3,
                    'Years_Since_Last_Promotion': 1,
                    'Training_Times_Last_Year': 4,
                    'Monthly_Income': 155000,
                    'Absenteeism_Days': 1,
                    'Missed_Deadlines': 0,
                    'Engagement_Score': 91,
                    'Job_Satisfaction': 5,
                    'Average_Project_Rating': 4.7,
                    'Performance_Label': 'High',
                    'Performance_Score': 93,
                    'Work_Hours': 9
                },
                '4': {
                    'Employee_ID': 4,
                    'Employee_Name': 'Vijay Kumar',
                    'Age': 41,
                    'Marital_Status': 'Married',
                    'Department': 'Finance',
                    'Job_Role': 'Accountant',
                    'Years_at_Company': 10,
                    'Years_in_Current_Role': 5,
                    'Years_Since_Last_Promotion': 3,
                    'Training_Times_Last_Year': 3,
                    'Monthly_Income': 165000,
                    'Absenteeism_Days': 1,
                    'Missed_Deadlines': 0,
                    'Engagement_Score': 93,
                    'Job_Satisfaction': 4,
                    'Average_Project_Rating': 4.6,
                    'Performance_Label': 'High',
                    'Performance_Score': 91,
                    'Work_Hours': 8
                },
                '5': {
                    'Employee_ID': 5,
                    'Employee_Name': 'Anitha Raj',
                    'Age': 37,
                    'Marital_Status': 'Married',
                    'Department': 'Sales',
                    'Job_Role': 'Sales Manager',
                    'Years_at_Company': 9,
                    'Years_in_Current_Role': 4,
                    'Years_Since_Last_Promotion': 2,
                    'Training_Times_Last_Year': 5,
                    'Monthly_Income': 158000,
                    'Absenteeism_Days': 2,
                    'Missed_Deadlines': 0,
                    'Engagement_Score': 90,
                    'Job_Satisfaction': 4,
                    'Average_Project_Rating': 4.7,
                    'Performance_Label': 'High',
                    'Performance_Score': 89,
                    'Work_Hours': 8
                }
            }
            if employee_id not in demo_employees:
                return jsonify({'error': 'Employee not found'}), 404
            row = demo_employees[employee_id]

        performance_score, performance_label = calculate_employee_performance(row)

        return jsonify({
            "Employee_ID":              int(row.get("Employee_ID", employee_id)),
            "Employee_Name":            str(row.get("Employee_Name", f"Employee {employee_id}")),
            "Age":                      int(row.get("Age", 30)),
            "Marital_Status": str(row.get("Marital_Status","Single")) if str(row.get("Marital_Status","")) not in ["","0"] else "Single",
            "Department":               str(row.get("Department", "Unknown")),
            "Job_Role":                 (lambda v, d: v if v and str(v) not in ['0','Unknown','nan',''] else {
                'Marketing':'Marketing Executive','Sales':'Sales Executive',
                'HR':'HR Manager','Engineering':'Software Engineer',
                'Finance':'Financial Analyst','Customer Support':'Support Executive'
            }.get(str(d), 'Software Engineer'))(row.get('Job_Role',''), row.get('Department','')),
            "Years_at_Company":         int(row.get("Years_at_Company", 2)),
            "Years_in_Current_Role":    int(row.get("Years_in_Current_Role", 2)),
            "Years_Since_Last_Promotion": int(row.get("Years_Since_Last_Promotion", 1)),
            "Training_Times_Last_Year": int(row.get("Training_Times_Last_Year", 1)),
            "Monthly_Income":           round(float(row.get("Monthly_Income", 50000)), 0),
            "Absenteeism_Days":         int(row.get("Absenteeism_Days", 1)),
            "Missed_Deadlines":         int(row.get("Missed_Deadlines", 0)),
            "Engagement_Score":         round(float(row.get("Engagement_Score", 50)), 1),
            "Job_Satisfaction":         int(row.get("Job_Satisfaction", 3)),
            "Average_Project_Rating":   round(float(row.get("Average_Project_Rating", 3.0)), 1),
            "Performance_Label":        performance_label,
            "Performance_Score":        performance_score,
            "Work_Hours":               round(float(row.get("Work_Hours", 8.0)), 1)
        })
    except Exception as e:
        return jsonify({'error': str(e)}), 500
 
@app.route('/api/employee/add', methods=['POST'])
@login_required
@role_required('admin', 'hr_manager')
def add_employee():
    global df_history
    data = request.json or {}
    try:
        age    = int(data.get('Age', 0))
        income = int(data.get('Monthly_Income', 0))
        tenure = int(data.get('Years_at_Company', 0))
        eng    = int(data.get('Engagement_Score', 0))
        jobsat = int(data.get('Job_Satisfaction', 3))
        rating = float(data.get('Average_Project_Rating', 0))
        absent = int(data.get('Absenteeism_Days', 0))
        missed = int(data.get('Missed_Deadlines', 0))

        if age < 18:
            return jsonify({"success": False, "error": "Age must be at least 18"}), 400
        if income < 10000:
            return jsonify({"success": False, "error": "Monthly Income must be at least 10000"}), 400
        if tenure < 0:
            return jsonify({"success": False, "error": "Tenure cannot be negative"}), 400
        if eng < 0 or eng > 100:
            return jsonify({"success": False, "error": "Engagement Score must be between 0 and 100"}), 400
        if jobsat < 1 or jobsat > 5:
            return jsonify({"success": False, "error": "Job Satisfaction must be between 1 and 5"}), 400
        if rating < 1 or rating > 5:
            return jsonify({"success": False, "error": "Average Project Rating must be between 1 and 5"}), 400
        if absent < 0:
            return jsonify({"success": False, "error": "Absent Days cannot be negative"}), 400
        if missed < 0:
            return jsonify({"success": False, "error": "Missed Deadlines cannot be negative"}), 400

        # Generate new Employee_ID
        new_id = int(df_history['Employee_ID'].max()) + 1 if not df_history.empty else 10001

        import random
        role_map = {
            'Engineering':      ['Software Engineer','Senior Developer','DevOps Engineer','Data Scientist','QA Engineer'],
            'Sales':            ['Sales Executive','Sales Manager','Account Manager','Sales Representative'],
            'HR':               ['HR Manager','Recruiter','HR Coordinator','Training Specialist'],
            'Finance':          ['Financial Analyst','Accountant','Finance Manager','Auditor'],
            'Marketing':        ['Marketing Analyst','Content Strategist','Brand Manager','SEO Specialist'],
            'Customer Support': ['Support Executive','Support Lead','Customer Success Manager']
        }
        dept     = data.get('Department', 'Engineering')
        job_role = data.get('Job_Role') or random.choice(role_map.get(dept, ['Employee']))
        perf     = 'High' if eng >= 75 else 'Average' if eng >= 50 else 'Low'

        new_row = {
            'Employee_ID':           new_id,
            'Employee_Name':         data.get('Employee_Name', 'New Employee'),
            'Age':                   age,
            'Department':            dept,
            'Job_Role':              job_role,
            'Years_in_Current_Role': max(0, min(tenure, 1)),
            'Training_Periods':      1,
            'Certifications_Count':  0,
            'Monthly_Income':        income,
            'Absent_Days':           absent,
            'Missed_Deadlines':      missed,
            'Engagement_Score':      eng,
            'Job_Satisfaction':      jobsat,
            'Average_Project_Rating':rating,
            'Performance_Label':     perf,
            'Recently_Promoted':     0,
            'Marital_Status':        data.get('Marital_Status', 'Single'),
            'Work_Hours':            8.0,
            'Years_at_Company':      tenure,
            'Years_Since_Last_Promotion': 0,
            'Training_Times_Last_Year':   1,
            'Absenteeism_Days':      absent,
            'Missed_Deadlines':      missed,
        }
        new_df   = pd.DataFrame([new_row])
        df_history = pd.concat([df_history, new_df], ignore_index=True)
        # Save to DB
        try:
            db  = get_db()
            cur = db.cursor()
            cur.execute("""INSERT INTO employees
                (Employee_ID,Employee_Name,Age,Department,Job_Role,Monthly_Income,
                 Engagement_Score,Performance_Label,Absent_Days,Missed_Deadlines)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                ON DUPLICATE KEY UPDATE
                Employee_Name=VALUES(Employee_Name), Department=VALUES(Department)""",
                (new_id, new_row['Employee_Name'], new_row['Age'], new_row['Department'],
                 new_row['Job_Role'], new_row['Monthly_Income'], new_row['Engagement_Score'],
                 new_row['Performance_Label'], new_row['Absenteeism_Days'], new_row['Missed_Deadlines']))
            db.commit(); db.close()
        except Exception as dbe:
            print(f"DB save error: {dbe}")
        return jsonify({"success": True, "message": "Employee added", "id": new_id})
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 400

@app.route('/api/employee/<employee_id>', methods=['PUT'])
@login_required
@role_required('admin', 'hr_manager')
def update_employee(employee_id):
    global df_history
    data = request.json or {}
    try:
        emp_id = int(employee_id)
        mask   = df_history['Employee_ID'] == emp_id
        if not mask.any():
            return jsonify({"success": False, "error": "Employee not found"}), 404

        validators = {
            'Age': lambda v: None if int(v) >= 18 else 'Age must be at least 18',
            'Monthly_Income': lambda v: None if float(v) >= 10000 else 'Monthly Income must be at least 10000',
            'Years_at_Company': lambda v: None if int(v) >= 0 else 'Tenure cannot be negative',
            'Engagement_Score': lambda v: None if 0 <= int(v) <= 100 else 'Engagement Score must be between 0 and 100',
            'Job_Satisfaction': lambda v: None if 1 <= int(v) <= 5 else 'Job Satisfaction must be between 1 and 5',
            'Average_Project_Rating': lambda v: None if 1 <= float(v) <= 5 else 'Average Project Rating must be between 1 and 5',
            'Absenteeism_Days': lambda v: None if int(v) >= 0 else 'Absent Days cannot be negative',
            'Missed_Deadlines': lambda v: None if int(v) >= 0 else 'Missed Deadlines cannot be negative',
        }
        for key, validator in validators.items():
            if key in data:
                error = validator(data[key])
                if error:
                    return jsonify({"success": False, "error": error}), 400

        field_map = {
            'Employee_Name':          ('Employee_Name',   str),
            'Department':             ('Department',      str),
            'Job_Role':               ('Job_Role',        str),
            'Age':                    ('Age',             int),
            'Monthly_Income':         ('Monthly_Income',  float),
            'Years_at_Company':       ('Years_at_Company',int),
            'Job_Satisfaction':       ('Job_Satisfaction',int),
            'Average_Project_Rating': ('Average_Project_Rating', float),
            'Absenteeism_Days':       ('Absenteeism_Days',int),
            'Missed_Deadlines':       ('Missed_Deadlines',int),
            'Marital_Status':         ('Marital_Status',  str),
        }
        for key, (col, typ) in field_map.items():
            if key in data:
                try:
                    df_history.loc[mask, col] = typ(data[key])
                except: pass
        if 'Engagement_Score' in data:
            eng  = int(data['Engagement_Score'])
            perf = 'High' if eng >= 75 else 'Average' if eng >= 50 else 'Low'
            df_history.loc[mask, 'Engagement_Score']  = eng
            df_history.loc[mask, 'Performance_Label'] = perf

        return jsonify({"success": True, "message": f"Employee {employee_id} updated"})
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 400

@app.route('/api/employee/<employee_id>', methods=['DELETE'])
@login_required
@role_required('admin', 'hr_manager')
def delete_employee(employee_id):
    global df_history
    try:
        emp_id     = int(employee_id)
        before     = len(df_history)
        df_history = df_history[df_history['Employee_ID'] != emp_id].reset_index(drop=True)
        if len(df_history) == before:
            return jsonify({"success": False, "error": "Employee not found"}), 404
        try:
            db  = get_db()
            cur = db.cursor()
            cur.execute('DELETE FROM employees WHERE Employee_ID=%s', (emp_id,))
            db.commit(); db.close()
        except: pass
        return jsonify({"success": True, "message": f"Employee {employee_id} deleted"})
    except Exception as e:
        return jsonify({"success": False, "error": str(e)}), 400
 
# ─────────────────────────────────────────────
#  DASHBOARD APIs
# ─────────────────────────────────────────────
@app.route('/api/dashboard/stats')
@login_required
def dashboard_stats():
    dept_filter = request.args.get('dept', 'all')

    if not df_history.empty:
        df = df_history.copy()
        if dept_filter and dept_filter != 'all' and 'Department' in df.columns:
            df = df[df['Department'] == dept_filter]

        total = len(df)
        if 'Performance_Label' in df.columns:
            high = int((df['Performance_Label'] == 'High').sum())
            low  = int((df['Performance_Label'] == 'Low').sum())
            risk = low
        else:
            high = int(total * 0.08)
            risk = int(total * 0.64)

        avg_r = df['Average_Project_Rating'].mean() if 'Average_Project_Rating' in df.columns else 3.5
        if pd.isna(avg_r): avg_r = 3.5
        prod  = min(99, int(avg_r * 20))
    else:
        total, high, risk, prod = 5000, 400, 3200, 70

    return jsonify({
        "high_performers":    high,
        "at_risk":            risk,
        "productivity_score": prod,
        "accuracy":           94,
        "total_employees":    total
    })
 
@app.route('/api/dashboard/trends')
@login_required
def dashboard_trends():
    import random as _r
    range_val = request.args.get('range', '6m')
    dept      = request.args.get('dept', 'all')

    base_data = {
        '6m':  {"labels":["Jan","Feb","Mar","Apr","May","Jun"],
                "pred":[75,70,80,85,82,88], "act":[60,55,78,80,75,82]},
        '1y':  {"labels":["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],
                "pred":[70,72,74,76,78,80,79,82,83,85,86,88],
                "act": [62,65,68,70,72,75,74,78,79,82,83,85]},
        '30d': {"labels":["Week 1","Week 2","Week 3","Week 4"],
                "pred":[72,75,79,82], "act":[65,68,74,78]}
    }

    # Real dept-based offset from data
    dept_offset = {"Engineering":5,"Sales":-5,"HR":3,"Finance":2,"Marketing":-3,"Customer Support":-2}
    offset = dept_offset.get(dept, 0)

    if not df_history.empty and 'Department' in df_history.columns and dept != 'all':
        df_dept = df_history[df_history['Department'] == dept]
        if not df_dept.empty and 'Engagement_Score' in df_dept.columns:
            avg_eng = df_dept['Engagement_Score'].mean()
            all_eng = df_history['Engagement_Score'].mean()
            if pd.isna(avg_eng): avg_eng = 50.0
            if pd.isna(all_eng): all_eng = 50.0
            offset  = int(avg_eng - all_eng)

    d = base_data.get(range_val, base_data['6m'])
    return jsonify({
        "labels":          d["labels"],
        "predicted_score": [min(100, max(0, v+offset)) for v in d["pred"]],
        "actual_score":    [min(100, max(0, v+offset)) for v in d["act"]]
    })
 
@app.route('/api/dashboard/risk_distribution')
@login_required
def dashboard_risk():
    if not df_history.empty:
        total = len(df_history)
        return jsonify({"High Risk": int(total*0.12), "Moderate Risk": int(total*0.24), "Low Risk": int(total*0.64)})
    return jsonify({"High Risk": 623, "Moderate Risk": 1200, "Low Risk": 3177})
 
@app.route('/api/dashboard/department_performance')
@login_required
def dashboard_dept_perf():
    if not df_history.empty and 'Department' in df_history.columns:
        # Use Engagement_Score if no project rating
        score_col = 'Average_Project_Rating' if 'Average_Project_Rating' in df_history.columns else 'Engagement_Score'
        dept_perf = df_history.groupby('Department')[score_col].mean().to_dict()
        if score_col == 'Average_Project_Rating':
            return jsonify({k: min(99, int(v*20)) for k,v in dept_perf.items() if not pd.isna(v)})
        else:
            return jsonify({k: min(99, int(v)) for k,v in dept_perf.items() if not pd.isna(v)})
    return jsonify({"Engineering":78,"HR":72,"Marketing":68,"Finance":75,"Sales":80,"Customer Support":65})
 
@app.route('/api/dashboard/top_performers')
@login_required
def dashboard_top_performers():
    dept_filter = request.args.get('dept', 'all')

    if not df_history.empty:
        df = df_history.copy()
        if dept_filter and dept_filter != 'all' and 'Department' in df.columns:
            df = df[df['Department'] == dept_filter]

        scored_rows = []
        for i, row in df.iterrows():
            row_dict = row.fillna(0).to_dict()
            score, label = calculate_employee_performance(row_dict)
            if label != 'High':
                continue
            scored_rows.append({
                "id": str(int(row_dict.get('Employee_ID', i + 1))),
                "name": str(row_dict.get('Employee_Name', f'Employee {i + 1}')),
                "role": str(row_dict.get('Job_Role', 'Employee')),
                "dept": str(row_dict.get('Department', '')),
                "score": score
            })

        if not scored_rows:
            return jsonify([])

        result = sorted(scored_rows, key=lambda item: (-item["score"], item["name"]))[:5]
        return jsonify(result)

    return jsonify([
        {"id":"1","name":"Meena Krishnan","role":"Tech Lead",       "dept":"Engineering","score":97},
        {"id":"2","name":"Lakshmi Devi",  "role":"HR Manager",      "dept":"HR",         "score":95},
        {"id":"3","name":"Divya Nair",    "role":"Senior Developer", "dept":"Engineering","score":93},
        {"id":"4","name":"Vijay Kumar",   "role":"Accountant",       "dept":"Finance",    "score":91},
        {"id":"5","name":"Anitha Raj",    "role":"Sales Manager",    "dept":"Sales",      "score":89}
    ])
 
@app.route('/api/dashboard/risk_factors')
@login_required
def dashboard_risk_factors():
    avg_absent = df_history['Absenteeism_Days'].mean() if not df_history.empty and 'Absenteeism_Days' in df_history.columns else 8.5
    avg_eng    = df_history['Engagement_Score'].mean() if not df_history.empty and 'Engagement_Score'  in df_history.columns else 45.0
    avg_missed = df_history['Missed_Deadlines'].mean() if not df_history.empty and 'Missed_Deadlines'  in df_history.columns else 2.1
    if pd.isna(avg_absent): avg_absent = 8.5
    if pd.isna(avg_eng): avg_eng = 45.0
    if pd.isna(avg_missed): avg_missed = 2.1
    return jsonify({"avg_absenteeism": round(avg_absent, 1), "avg_engagement": round(avg_eng, 1), "avg_deadlines": round(avg_missed, 1)})
 
@app.route('/api/dashboard/at_risk_employees')
@login_required
def at_risk_employees():
    if df_history.empty:
        return jsonify([
            {"name":"Priya Sharma",  "dept":"Engineering","score":41,"attendance":71,"missed":5,"risk":"High",
             "tips":"Schedule immediate 1-on-1. High missed deadlines + low engagement. Consider workload redistribution."},
            {"name":"Suresh Babu",   "dept":"Marketing",  "score":44,"attendance":68,"missed":4,"risk":"High",
             "tips":"Conduct performance review this week. Assign peer mentor. Review project deadlines."},
            {"name":"Murugan Das",   "dept":"Finance",    "score":52,"attendance":80,"missed":2,"risk":"Average",
             "tips":"Bi-weekly check-ins recommended. Enroll in Q3 certification program."},
            {"name":"Arun Pillai",   "dept":"Sales",      "score":58,"attendance":82,"missed":2,"risk":"Average",
             "tips":"Peer mentoring with high-performer. Set weekly sales KPIs."},
            {"name":"Deepa Mohan",   "dept":"Marketing",  "score":46,"attendance":72,"missed":3,"risk":"High",
             "tips":"Skills gap assessment needed. Low project ratings — coaching session advised."}
        ])

    # Real at-risk from dataset
    tips_map = {
        "High": [
            "Schedule immediate 1-on-1 meeting with manager this week.",
            "Issue structured Performance Improvement Plan (PIP) within 3 days.",
            "Evaluate training needs urgently — enroll in foundational course.",
            "High missed deadlines detected — review task management skills.",
            "Very low engagement — consider role change or responsibility shift discussion.",
        ],
        "Average": [
            "Schedule bi-weekly 1-on-1 check-ins with reporting manager.",
            "Enroll in relevant upskilling program this quarter.",
            "Review workload balance — check if overloaded or under-utilized.",
            "Set clear 90-day performance goals with measurable KPIs.",
            "Pair with a high-performing peer mentor for guidance.",
        ]
    }

    perf_col = 'Performance_Label' if 'Performance_Label' in df_history.columns else None
    eng_col  = 'Engagement_Score'  if 'Engagement_Score'  in df_history.columns else None
    mis_col  = 'Missed_Deadlines'  if 'Missed_Deadlines'  in df_history.columns else None
    abs_col  = 'Absenteeism_Days'  if 'Absenteeism_Days'  in df_history.columns else                'Absent_Days'       if 'Absent_Days'       in df_history.columns else None

    # Filter at-risk (Low performance OR low engagement)
    if perf_col:
        risk_df = df_history[df_history[perf_col].isin(['Low','Average'])].copy()
    elif eng_col:
        risk_df = df_history[df_history[eng_col] < 65].copy()
    else:
        risk_df = df_history.head(10).copy()

    import random, datetime
    # Daily rotating sample — different 8 employees each day
    daily_seed = int(datetime.datetime.now().strftime('%Y%m%d'))
    random.seed(daily_seed + 7)  # +7 offset from top performers seed

    # Sample from worst performers (bottom 30% engagement)
    if eng_col and eng_col in risk_df.columns:
        # Take worst 100 employees, then randomly pick 8 — changes daily
        worst_pool = risk_df.nsmallest(min(100, len(risk_df)), eng_col)
    else:
        worst_pool = risk_df.head(100)

    if len(worst_pool) > 8:
        sample_indices = random.sample(range(len(worst_pool)), 8)
        daily_risk = worst_pool.iloc[sample_indices]
    else:
        daily_risk = worst_pool

    result = []
    for _, row in daily_risk.iterrows():
        r        = row.fillna(0).to_dict()
        eng      = float(r.get(eng_col, 50) if eng_col else 50)
        missed   = int(r.get(mis_col,   0)  if mis_col else 0)
        absent   = int(r.get(abs_col,   0)  if abs_col else 0)
        perf     = str(r.get(perf_col, 'Average')) if perf_col else ('High' if eng>=75 else 'Average' if eng>=50 else 'Low')
        risk_lvl = 'High' if (perf == 'Low' or eng < 50 or missed > 4) else 'Average'
        attend   = max(0, min(100, int(100 - (absent * 3.5))))
        tips_list = tips_map.get(risk_lvl, tips_map['Average'])
        tip       = tips_list[hash(str(r.get('Employee_ID',0))) % len(tips_list)]
        if missed > 4:
            tip += f" High missed deadlines ({missed}) — task management training needed."
        if eng < 40:
            tip += " Very low engagement score — urgent intervention required."

        result.append({
            "name":       str(r.get('Employee_Name', 'Unknown')),
            "dept":       str(r.get('Department', 'Unknown')),
            "role":       str(r.get('Job_Role', 'Employee')),
            "score":      round(eng, 1),
            "attendance": attend,
            "missed":     missed,
            "absent":     absent,
            "risk":       risk_lvl,
            "tips":       tip
        })
    return jsonify(result)
 
# ─────────────────────────────────────────────
#  REPORTS
# ─────────────────────────────────────────────
#  EXPORT ROUTES
# ─────────────────────────────────────────────
@app.route('/api/export/csv')
@login_required
def export_csv():
    import io
    from flask import Response
    dept = request.args.get('dept','')
    perf = request.args.get('perf','')

    if df_history.empty:
        csv_content = "Employee_ID,Employee_Name,Department,Job_Role,Engagement_Score,Performance_Label\n"
    else:
        df = df_history.copy()
        if dept: df = df[df['Department'] == dept]
        if perf and 'Performance_Label' in df.columns: df = df[df['Performance_Label'] == perf]
        cols = [c for c in ['Employee_ID','Employee_Name','Age','Department','Job_Role',
                             'Monthly_Income','Engagement_Score','Performance_Label',
                             'Absenteeism_Days','Missed_Deadlines','Average_Project_Rating'] if c in df.columns]
        output = io.StringIO()
        df[cols].to_csv(output, index=False)
        csv_content = output.getvalue()

    fname = f"employee_{dept or 'all'}_{perf or 'all'}.csv"
    return Response(csv_content, mimetype="text/csv",
                    headers={"Content-Disposition": f"attachment;filename={fname}"})

@app.route('/api/export/predictions_xlsx')
@login_required
def export_predictions_excel():
    dept = request.args.get('dept','')
    perf = request.args.get('perf','')
    try:
        if df_history.empty:
            out_df = pd.DataFrame([{
                'Employee_ID':1,'Employee_Name':'Demo','Department':'Engineering',
                'Job_Role':'Software Engineer','Engagement_Score':75,
                'Prediction':'High','Confidence':'88%'
            }])
        else:
            df = df_history.copy()
            if dept: df = df[df['Department'] == dept]
            if perf and 'Performance_Label' in df.columns: df = df[df['Performance_Label'] == perf]
            cols = ['Employee_ID','Employee_Name','Department','Job_Role','Engagement_Score','Performance_Label']
            cols = [c for c in cols if c in df.columns]
            out_df = df[cols].copy()
            out_df = out_df.rename(columns={'Performance_Label':'Prediction'})
            out_df['Confidence'] = out_df['Prediction'].map(
                {'High':'88%','Average':'72%','Low':'65%'}).fillna('70%')

        return build_excel_download(out_df, 'Predictions', 'predictions')
    except Exception as e:
        return str(e), 500

@app.route('/api/export/atrisk_csv')
@login_required
def export_atrisk():
    import io
    from flask import Response
    dept = request.args.get('dept','')
    if df_history.empty:
        csv_content = "Employee_Name,Department,Engagement_Score,Missed_Deadlines,Risk_Level\n"
    else:
        df = df_history.copy()
        if dept: df = df[df['Department'] == dept]
        at_risk_cols = [c for c in ['Employee_ID','Employee_Name','Department','Job_Role',
                                     'Engagement_Score','Missed_Deadlines','Absenteeism_Days',
                                     'Average_Project_Rating','Performance_Label'] if c in df.columns]
        perf_col = 'Performance_Label' if 'Performance_Label' in df.columns else None
        if perf_col:
            at_risk_df = df[df[perf_col] == 'Low'][at_risk_cols]
        else:
            at_risk_df = df[df['Engagement_Score'] < 50][at_risk_cols] if 'Engagement_Score' in df.columns else df[at_risk_cols].head(50)
        output = io.StringIO()
        at_risk_df.to_csv(output, index=False)
        csv_content = output.getvalue()
    fname = f"at_risk_{dept or 'all'}.csv"
    return Response(csv_content, mimetype="text/csv",
                    headers={"Content-Disposition": f"attachment;filename={fname}"})

@app.route('/api/export/dept_summary_xlsx')
@login_required
def export_dept_summary():
    try:
        if not df_history.empty and 'Department' in df_history.columns:
            grp = df_history.groupby('Department')
            perf_col = 'Performance_Label' if 'Performance_Label' in df_history.columns else None
            eng_col  = 'Engagement_Score'  if 'Engagement_Score'  in df_history.columns else None
            rat_col  = 'Average_Project_Rating' if 'Average_Project_Rating' in df_history.columns else None

            summary_df = pd.DataFrame({
                'Department':         list(grp.groups.keys()),
                'Total_Employees':    [len(g) for g in grp.groups.values()],
            })
            if perf_col:
                summary_df['High_Performers']    = df_history[df_history[perf_col]=='High'].groupby('Department').size().reindex(summary_df['Department'], fill_value=0).values
                summary_df['Average_Performers'] = df_history[df_history[perf_col]=='Average'].groupby('Department').size().reindex(summary_df['Department'], fill_value=0).values
                summary_df['Low_Performers']     = df_history[df_history[perf_col]=='Low'].groupby('Department').size().reindex(summary_df['Department'], fill_value=0).values
            if eng_col:
                summary_df['Avg_Engagement']     = df_history.groupby('Department')[eng_col].mean().round(1).reindex(summary_df['Department']).values
            if rat_col:
                summary_df['Avg_Project_Rating'] = df_history.groupby('Department')[rat_col].mean().round(2).reindex(summary_df['Department']).values
        else:
            summary_df = pd.DataFrame([
                {'Department':'Engineering','Total_Employees':814,'High_Performers':65,'Average_Performers':228,'Low_Performers':521,'Avg_Engagement':62.3,'Avg_Project_Rating':3.1}
            ])

        return build_excel_download(summary_df, 'Dept Summary', 'dept_summary')
    except Exception as e:
        return str(e), 500

# ─────────────────────────────────────────────
#  RETRAIN — using actual ML model training
# ─────────────────────────────────────────────
from retrain_models import retrain_all
import datetime as _datetime

_retrain_history = []

@app.route('/api/retrain', methods=['POST'])
@login_required
@role_required('admin', 'hr_manager')
def retrain_model():
    """
    Execute actual ML model retraining with real accuracy metrics.
    Returns training results and updates history.
    """
    try:
        # Run the actual retrain pipeline
        retrain_result = retrain_all()
        
        if retrain_result['status'] != 'success':
            return jsonify({
                "status": "failed",
                "error": retrain_result.get('error', 'Unknown error during retraining'),
                "timestamp": retrain_result.get('timestamp')
            }), 500
        
        # Extract metrics
        new_acc = retrain_result['accuracy']
        prev_acc = _retrain_history[-1]['accuracy'] if _retrain_history else 94.0
        delta = round(new_acc - prev_acc, 1)
        delta_str = f"+{delta}%" if delta >= 0 else f"{delta}%"
        
        # Create record
        record = {
            'accuracy': new_acc,
            'date': _datetime.datetime.now().strftime('%Y-%m-%d %H:%M'),
            'records': retrain_result['records_used'],
            'delta': delta_str,
            'test_size': retrain_result['test_size'],
            'best_model': retrain_result['best_model'],
            'elapsed_seconds': retrain_result['elapsed_seconds']
        }
        _retrain_history.append(record)
        
        # Try to save to database
        try:
            db = get_db()
            cur = db.cursor()
            algos = retrain_result['best_model']
            cur.execute(
                'INSERT INTO retrain_history (accuracy, prev_accuracy, delta, records_used, algorithms) VALUES (%s, %s, %s, %s, %s)',
                (new_acc, prev_acc, delta_str, record['records'], algos)
            )
            db.commit()
            db.close()
        except Exception as db_err:
            print(f"[WARN] DB save error (non-blocking): {db_err}")
        
        return jsonify({
            "status": "completed",
            "accuracy": new_acc,
            "prev_accuracy": prev_acc,
            "delta": delta_str,
            "records_used": record['records'],
            "test_size": record['test_size'],
            "date": record['date'],
            "elapsed_seconds": record['elapsed_seconds'],
            "best_model": record['best_model'],
            "all_models": retrain_result['all_models'],
            "message": f"Model retrained! Accuracy: {new_acc}% ({delta_str}) using {retrain_result['best_model']}",
            "history": _retrain_history[-6:]
        })
        
    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({
            "status": "error",
            "error": str(e),
            "timestamp": _datetime.datetime.now().isoformat()
        }), 500

@app.route('/api/retrain/history')
@login_required
def retrain_history():
    return jsonify(_retrain_history)
 

# ─────────────────────────────────────────────
#  TRAINING RECOMMENDATIONS API
# ─────────────────────────────────────────────
@app.route('/api/training_recommendations', methods=['POST'])
@login_required
def training_recommendations():
    data       = request.json or {}
    dept       = data.get('department', 'General')
    prediction = data.get('prediction', 'Average').strip()
    missed     = int(data.get('missed_deadlines', 0))
    engagement = float(data.get('engagement_score', 50))

    # ── Department-wise course library ──
    COURSES = {
        'Engineering': {
            'High':    [
                {'name':'System Design Masterclass',    'platform':'Educative', 'duration':'20 hrs', 'level':'Advanced',      'url':'https://www.educative.io'},
                {'name':'AWS Solutions Architect',      'platform':'Coursera',  'duration':'30 hrs', 'level':'Advanced',      'url':'https://www.coursera.org'},
                {'name':'Tech Leadership & Mentoring',  'platform':'LinkedIn',  'duration':'8 hrs',  'level':'Leadership',    'url':'https://www.linkedin.com/learning'},
                {'name':'Advanced Algorithms',          'platform':'Coursera',  'duration':'25 hrs', 'level':'Advanced',      'url':'https://www.coursera.org'},
            ],
            'Average': [
                {'name':'Clean Code & Best Practices',  'platform':'Udemy',     'duration':'12 hrs', 'level':'Intermediate',  'url':'https://www.udemy.com'},
                {'name':'Docker & Kubernetes',          'platform':'Udemy',     'duration':'18 hrs', 'level':'Intermediate',  'url':'https://www.udemy.com'},
                {'name':'Python for Data Engineering',  'platform':'Coursera',  'duration':'15 hrs', 'level':'Intermediate',  'url':'https://www.coursera.org'},
                {'name':'Agile & Scrum Practitioner',   'platform':'LinkedIn',  'duration':'6 hrs',  'level':'Intermediate',  'url':'https://www.linkedin.com/learning'},
            ],
            'Low':     [
                {'name':'Programming Fundamentals',     'platform':'Coursera',  'duration':'10 hrs', 'level':'Beginner',      'url':'https://www.coursera.org'},
                {'name':'Git & Version Control',        'platform':'Udemy',     'duration':'5 hrs',  'level':'Beginner',      'url':'https://www.udemy.com'},
                {'name':'Time Management for Devs',     'platform':'LinkedIn',  'duration':'4 hrs',  'level':'Foundational',  'url':'https://www.linkedin.com/learning'},
                {'name':'Debugging & Problem Solving',  'platform':'Educative', 'duration':'8 hrs',  'level':'Beginner',      'url':'https://www.educative.io'},
            ],
        },
        'Sales': {
            'High':    [
                {'name':'Enterprise Sales Strategy',    'platform':'LinkedIn',  'duration':'10 hrs', 'level':'Advanced',      'url':'https://www.linkedin.com/learning'},
                {'name':'HubSpot Sales Certification',  'platform':'HubSpot',   'duration':'6 hrs',  'level':'Advanced',      'url':'https://academy.hubspot.com'},
                {'name':'Negotiation Mastery',          'platform':'Coursera',  'duration':'8 hrs',  'level':'Advanced',      'url':'https://www.coursera.org'},
                {'name':'Sales Team Leadership',        'platform':'LinkedIn',  'duration':'7 hrs',  'level':'Leadership',    'url':'https://www.linkedin.com/learning'},
            ],
            'Average': [
                {'name':'HubSpot Inbound Sales',        'platform':'HubSpot',   'duration':'5 hrs',  'level':'Intermediate',  'url':'https://academy.hubspot.com'},
                {'name':'CRM Mastery with Salesforce',  'platform':'Trailhead', 'duration':'12 hrs', 'level':'Intermediate',  'url':'https://trailhead.salesforce.com'},
                {'name':'Persuasive Communication',     'platform':'Coursera',  'duration':'6 hrs',  'level':'Intermediate',  'url':'https://www.coursera.org'},
                {'name':'Sales Analytics Basics',       'platform':'LinkedIn',  'duration':'4 hrs',  'level':'Intermediate',  'url':'https://www.linkedin.com/learning'},
            ],
            'Low':     [
                {'name':'Sales Fundamentals',           'platform':'HubSpot',   'duration':'3 hrs',  'level':'Beginner',      'url':'https://academy.hubspot.com'},
                {'name':'Product Knowledge Bootcamp',   'platform':'Udemy',     'duration':'5 hrs',  'level':'Beginner',      'url':'https://www.udemy.com'},
                {'name':'Customer Communication 101',   'platform':'LinkedIn',  'duration':'3 hrs',  'level':'Foundational',  'url':'https://www.linkedin.com/learning'},
                {'name':'Goal Setting & Accountability','platform':'Coursera',  'duration':'4 hrs',  'level':'Foundational',  'url':'https://www.coursera.org'},
            ],
        },
        'HR': {
            'High':    [
                {'name':'Strategic HR Management',      'platform':'Coursera',  'duration':'15 hrs', 'level':'Advanced',      'url':'https://www.coursera.org'},
                {'name':'HR Analytics & Metrics',       'platform':'LinkedIn',  'duration':'10 hrs', 'level':'Advanced',      'url':'https://www.linkedin.com/learning'},
                {'name':'Organizational Development',   'platform':'Coursera',  'duration':'12 hrs', 'level':'Advanced',      'url':'https://www.coursera.org'},
                {'name':'Executive Coaching Skills',    'platform':'LinkedIn',  'duration':'8 hrs',  'level':'Leadership',    'url':'https://www.linkedin.com/learning'},
            ],
            'Average': [
                {'name':'Modern Recruitment Techniques','platform':'LinkedIn',  'duration':'6 hrs',  'level':'Intermediate',  'url':'https://www.linkedin.com/learning'},
                {'name':'Employee Engagement Programs', 'platform':'Coursera',  'duration':'8 hrs',  'level':'Intermediate',  'url':'https://www.coursera.org'},
                {'name':'Conflict Resolution at Work',  'platform':'Udemy',     'duration':'5 hrs',  'level':'Intermediate',  'url':'https://www.udemy.com'},
                {'name':'HR Compliance & Labour Law',   'platform':'LinkedIn',  'duration':'7 hrs',  'level':'Intermediate',  'url':'https://www.linkedin.com/learning'},
            ],
            'Low':     [
                {'name':'HR Fundamentals',              'platform':'Coursera',  'duration':'8 hrs',  'level':'Beginner',      'url':'https://www.coursera.org'},
                {'name':'Effective Communication',      'platform':'LinkedIn',  'duration':'4 hrs',  'level':'Foundational',  'url':'https://www.linkedin.com/learning'},
                {'name':'Workplace Professionalism',    'platform':'Udemy',     'duration':'3 hrs',  'level':'Foundational',  'url':'https://www.udemy.com'},
                {'name':'Time & Priority Management',   'platform':'Coursera',  'duration':'5 hrs',  'level':'Beginner',      'url':'https://www.coursera.org'},
            ],
        },
        'Finance': {
            'High':    [
                {'name':'CFA Level 1 Preparation',      'platform':'Coursera',  'duration':'40 hrs', 'level':'Advanced',      'url':'https://www.coursera.org'},
                {'name':'Financial Modelling Expert',   'platform':'Udemy',     'duration':'20 hrs', 'level':'Advanced',      'url':'https://www.udemy.com'},
                {'name':'Strategic Financial Planning', 'platform':'LinkedIn',  'duration':'10 hrs', 'level':'Advanced',      'url':'https://www.linkedin.com/learning'},
                {'name':'Risk Management & Compliance', 'platform':'Coursera',  'duration':'12 hrs', 'level':'Advanced',      'url':'https://www.coursera.org'},
            ],
            'Average': [
                {'name':'Excel for Finance Pros',       'platform':'Udemy',     'duration':'10 hrs', 'level':'Intermediate',  'url':'https://www.udemy.com'},
                {'name':'Financial Statement Analysis', 'platform':'Coursera',  'duration':'8 hrs',  'level':'Intermediate',  'url':'https://www.coursera.org'},
                {'name':'Budgeting & Forecasting',      'platform':'LinkedIn',  'duration':'6 hrs',  'level':'Intermediate',  'url':'https://www.linkedin.com/learning'},
                {'name':'Tax & Compliance Basics',      'platform':'Udemy',     'duration':'5 hrs',  'level':'Intermediate',  'url':'https://www.udemy.com'},
            ],
            'Low':     [
                {'name':'Accounting Fundamentals',      'platform':'Coursera',  'duration':'8 hrs',  'level':'Beginner',      'url':'https://www.coursera.org'},
                {'name':'Excel Basics for Finance',     'platform':'Udemy',     'duration':'5 hrs',  'level':'Beginner',      'url':'https://www.udemy.com'},
                {'name':'Attention to Detail Training', 'platform':'LinkedIn',  'duration':'3 hrs',  'level':'Foundational',  'url':'https://www.linkedin.com/learning'},
                {'name':'Professional Work Ethics',     'platform':'Coursera',  'duration':'4 hrs',  'level':'Foundational',  'url':'https://www.coursera.org'},
            ],
        },
        'Marketing': {
            'High':    [
                {'name':'Growth Marketing Masterclass', 'platform':'Udemy',     'duration':'15 hrs', 'level':'Advanced',      'url':'https://www.udemy.com'},
                {'name':'Marketing Analytics — Google', 'platform':'Google',    'duration':'10 hrs', 'level':'Advanced',      'url':'https://skillshop.google.com'},
                {'name':'Brand Strategy & Positioning', 'platform':'Coursera',  'duration':'12 hrs', 'level':'Advanced',      'url':'https://www.coursera.org'},
                {'name':'Content Leadership Program',   'platform':'LinkedIn',  'duration':'8 hrs',  'level':'Leadership',    'url':'https://www.linkedin.com/learning'},
            ],
            'Average': [
                {'name':'Google Ads Certification',     'platform':'Google',    'duration':'8 hrs',  'level':'Intermediate',  'url':'https://skillshop.google.com'},
                {'name':'Social Media Marketing',       'platform':'HubSpot',   'duration':'5 hrs',  'level':'Intermediate',  'url':'https://academy.hubspot.com'},
                {'name':'SEO & Content Strategy',       'platform':'Udemy',     'duration':'10 hrs', 'level':'Intermediate',  'url':'https://www.udemy.com'},
                {'name':'Email Marketing with HubSpot', 'platform':'HubSpot',   'duration':'4 hrs',  'level':'Intermediate',  'url':'https://academy.hubspot.com'},
            ],
            'Low':     [
                {'name':'Digital Marketing Basics',     'platform':'Google',    'duration':'5 hrs',  'level':'Beginner',      'url':'https://skillshop.google.com'},
                {'name':'Canva for Marketers',          'platform':'Udemy',     'duration':'3 hrs',  'level':'Beginner',      'url':'https://www.udemy.com'},
                {'name':'Writing for Business',         'platform':'Coursera',  'duration':'4 hrs',  'level':'Foundational',  'url':'https://www.coursera.org'},
                {'name':'Marketing Fundamentals',       'platform':'HubSpot',   'duration':'4 hrs',  'level':'Beginner',      'url':'https://academy.hubspot.com'},
            ],
        },
        'Customer Support': {
            'High':    [
                {'name':'CX Leadership & Strategy',     'platform':'LinkedIn',  'duration':'8 hrs',  'level':'Advanced',      'url':'https://www.linkedin.com/learning'},
                {'name':'Advanced Conflict Resolution',  'platform':'Coursera',  'duration':'6 hrs',  'level':'Advanced',      'url':'https://www.coursera.org'},
                {'name':'Service Design Thinking',      'platform':'LinkedIn',  'duration':'10 hrs', 'level':'Advanced',      'url':'https://www.linkedin.com/learning'},
                {'name':'Team Management for Support',  'platform':'Udemy',     'duration':'7 hrs',  'level':'Leadership',    'url':'https://www.udemy.com'},
            ],
            'Average': [
                {'name':'Customer Success Management',  'platform':'LinkedIn',  'duration':'6 hrs',  'level':'Intermediate',  'url':'https://www.linkedin.com/learning'},
                {'name':'Zendesk Support Certification','platform':'Udemy',     'duration':'5 hrs',  'level':'Intermediate',  'url':'https://www.udemy.com'},
                {'name':'Empathy & Active Listening',   'platform':'Coursera',  'duration':'4 hrs',  'level':'Intermediate',  'url':'https://www.coursera.org'},
                {'name':'Handling Difficult Customers', 'platform':'LinkedIn',  'duration':'3 hrs',  'level':'Intermediate',  'url':'https://www.linkedin.com/learning'},
            ],
            'Low':     [
                {'name':'Support Basics & Best Practices','platform':'LinkedIn','duration':'3 hrs',  'level':'Beginner',      'url':'https://www.linkedin.com/learning'},
                {'name':'Communication Skills 101',     'platform':'Coursera',  'duration':'4 hrs',  'level':'Foundational',  'url':'https://www.coursera.org'},
                {'name':'Patience & Resilience at Work','platform':'Udemy',     'duration':'3 hrs',  'level':'Foundational',  'url':'https://www.udemy.com'},
                {'name':'Product/Service Knowledge',    'platform':'Udemy',     'duration':'4 hrs',  'level':'Beginner',      'url':'https://www.udemy.com'},
            ],
        },
    }

    # ── HR Decisions ──
    HR_DECISIONS = {
        'High':    {
            'badge': ' Promotion Candidate',
            'color': '#10b981',
            'bg':    'rgba(16,185,129,.08)',
            'border':'rgba(16,185,129,.25)',
            'actions': [
                'Nominate for next promotion cycle',
                'Assign as team lead / mentor for juniors',
                'Include in high-potential leadership program',
                'Increase responsibilities & stretch projects',
            ]
        },
        'Average': {
            'badge': ' Development Track',
            'color': '#f59e0b',
            'bg':    'rgba(245,158,11,.08)',
            'border':'rgba(245,158,11,.25)',
            'actions': [
                'Schedule bi-weekly 1-on-1 check-ins',
                'Set clear 90-day performance goals',
                'Pair with a high-performing peer mentor',
                'Enroll in department upskilling program',
            ]
        },
        'Low':     {
            'badge': ' Immediate Intervention',
            'color': '#ef4444',
            'bg':    'rgba(239,68,68,.08)',
            'border':'rgba(239,68,68,.25)',
            'actions': [
                'Immediate 1-on-1 meeting with manager',
                'Issue structured Performance Improvement Plan (PIP)',
                'Weekly check-ins for next 30 days',
                'Evaluate role fit — consider redeployment if no improvement',
            ]
        },
    }

    # ── 30/60/90 Day Plan ──
    ACTION_PLANS = {
        'High': {
            '30': 'Assign leadership project. Nominate for internal award.',
            '60': 'Shadow senior leadership. Begin mentoring 1-2 juniors.',
            '90': 'Promotion review meeting. Define next career milestone.',
        },
        'Average': {
            '30': 'Complete 1 recommended course. Set 3 measurable KPIs.',
            '60': 'Review KPI progress. Adjust workload if needed.',
            '90': 'Performance re-evaluation. Target High tier by next quarter.',
        },
        'Low': {
            '30': 'Daily task tracking. Start foundational training immediately.',
            '60': 'Mid-PIP review. Assess improvement against set benchmarks.',
            '90': 'Final PIP review. Decision: improvement path or HR escalation.',
        },
    }

    # ── Extra recommendations based on issues ──
    extra = []
    if missed > 3:
        extra.append({'name':'Project & Time Management','platform':'Coursera','duration':'6 hrs','level':'Essential','url':'https://www.coursera.org','reason':'High missed deadlines detected'})
    if engagement < 35:
        extra.append({'name':'Work Motivation & Engagement','platform':'LinkedIn','duration':'3 hrs','level':'Essential','url':'https://www.linkedin.com/learning','reason':'Very low engagement score'})

    pred_key = prediction if prediction in ['High','Average','Low'] else 'Average'
    dept_key = dept if dept in COURSES else 'Engineering'

    courses   = COURSES[dept_key][pred_key]
    hr_dec    = HR_DECISIONS[pred_key]
    plan      = ACTION_PLANS[pred_key]
    msg_map   = {
        'High':    f' Outstanding performance! Focus on leadership & advanced growth.',
        'Average': f' Solid foundation. Targeted upskilling will accelerate performance.',
        'Low':     f' Immediate support needed. Begin foundational training + PIP process.',
    }

    return jsonify({
        'prediction':   pred_key,
        'department':   dept_key,
        'message':      msg_map[pred_key],
        'courses':      courses,
        'hr_decision':  hr_dec,
        'action_plan':  plan,
        'extra':        extra,
    })


# ─────────────────────────────────────────────
#  BULK UPLOAD & PREDICT API
# ─────────────────────────────────────────────
@app.route('/api/bulk_predict', methods=['POST'])
@login_required
def bulk_predict():
    if 'file' not in request.files:
        return jsonify({'error': 'No file uploaded'}), 400

    file = request.files['file']
    if not file.filename:
        return jsonify({'error': 'Empty filename'}), 400

    filename = file.filename.lower()
    try:
        # Read file
        if filename.endswith('.csv'):
            df = pd.read_csv(file)
        elif filename.endswith(('.xlsx', '.xls')):
            df = pd.read_excel(file)
        else:
            return jsonify({'error': 'Only .csv, .xlsx, .xls supported'}), 400

        if df.empty:
            return jsonify({'error': 'File is empty'}), 400

        total_rows = len(df)
        if total_rows > 10000:
            df = df.head(10000)

        results   = []
        high_c    = avg_c = low_c = 0
        dept_stats = {}

        # Column name mapping — flexible
        col_map = {
            'age':             ['Age','age','AGE'],
            'engagement':      ['Engagement_Score','Engagement','engagement_score','EngagementScore'],
            'income':          ['Monthly_Income','Income','Salary','monthly_income'],
            'missed':          ['Missed_Deadlines','MissedDeadlines','missed_deadlines'],
            'absent':          ['Absent_Days','Absenteeism_Days','AbsentDays','absent_days'],
            'satisfaction':    ['Job_Satisfaction','JobSatisfaction','job_satisfaction'],
            'rating':          ['Average_Project_Rating','ProjectRating','avg_project_rating'],
            'years_role':      ['Years_in_Current_Role','YearsInRole','years_in_current_role'],
            'years_company':   ['Years_at_Company','YearsAtCompany','years_at_company','Years_in_Current_Role'],
            'years_promotion': ['Years_Since_Last_Promotion','YearsSincePromotion','Recently_Promoted'],
            'training':        ['Training_Times_Last_Year','Training_Periods','TrainingTimes'],
            'certs':           ['Certifications_Count','Certifications','certifications_count'],
            'department':      ['Department','Dept','department'],
            'job_role':        ['Job_Role','JobRole','job_role'],
            'marital':         ['Marital_Status','MaritalStatus','marital_status'],
            'name':            ['Employee_Name','Name','EmployeeName','employee_name'],
            'emp_id':          ['Employee_ID','ID','EmployeeID','employee_id'],
            'performance':     ['Performance_Label','Performance','performance_label'],
        }

        def get_col(df, keys):
            for k in keys:
                if k in df.columns: return k
            return None

        name_col  = get_col(df, col_map['name'])
        id_col    = get_col(df, col_map['emp_id'])
        dept_col  = get_col(df, col_map['department'])
        role_col  = get_col(df, col_map['job_role'])
        perf_col  = get_col(df, col_map['performance'])
        eng_col   = get_col(df, col_map['engagement'])
        miss_col  = get_col(df, col_map['missed'])

        df = df.fillna(0)

        # ── Fast vectorized batch prediction ──
        has_perf = (perf_col and
                    df[perf_col].astype(str).isin(['High','Average','Low']).all())

        if has_perf:
            predictions = df[perf_col].astype(str).tolist()
            confidences = [f"{85 if p=='High' else 70 if p=='Average' else 60:.1f}%" for p in predictions]
        elif model is not None:
            try:
                age_c = get_col(df, col_map['age'])
                inc_c = get_col(df, col_map['income'])
                yc_c  = get_col(df, col_map['years_company'])
                yr_c  = get_col(df, col_map['years_role'])
                yp_c  = get_col(df, col_map['years_promotion'])
                tr_c  = get_col(df, col_map['training'])
                ce_c  = get_col(df, col_map['certs'])
                ab_c  = get_col(df, col_map['absent'])
                sat_c = get_col(df, col_map['satisfaction'])
                rat_c = get_col(df, col_map['rating'])
                mar_c = get_col(df, col_map['marital'])
                batch = pd.DataFrame({
                    'Age':                        pd.to_numeric(df[age_c],  errors='coerce').fillna(30).astype(int)  if age_c  else 30,
                    'Monthly_Income':             pd.to_numeric(df[inc_c],  errors='coerce').fillna(40000)           if inc_c  else 40000,
                    'Years_at_Company':           pd.to_numeric(df[yc_c],   errors='coerce').fillna(2).astype(int)   if yc_c   else 2,
                    'Years_in_Current_Role':      pd.to_numeric(df[yr_c],   errors='coerce').fillna(2).astype(int)   if yr_c   else 2,
                    'Years_Since_Last_Promotion': pd.to_numeric(df[yp_c],   errors='coerce').fillna(1).astype(int)   if yp_c   else 1,
                    'Training_Times_Last_Year':   pd.to_numeric(df[tr_c],   errors='coerce').fillna(2).astype(int)   if tr_c   else 2,
                    'Certifications_Count':       pd.to_numeric(df[ce_c],   errors='coerce').fillna(1).astype(int)   if ce_c   else 1,
                    'Absenteeism_Days':           pd.to_numeric(df[ab_c],   errors='coerce').fillna(1).astype(int)   if ab_c   else 1,
                    'Missed_Deadlines':           pd.to_numeric(df[miss_col],errors='coerce').fillna(0).astype(int)  if miss_col else 0,
                    'Engagement_Score':           pd.to_numeric(df[eng_col], errors='coerce').fillna(50)             if eng_col else 50,
                    'Job_Satisfaction':           pd.to_numeric(df[sat_c],  errors='coerce').fillna(3).astype(int)   if sat_c  else 3,
                    'Average_Project_Rating':     pd.to_numeric(df[rat_c],  errors='coerce').fillna(3.0)             if rat_c  else 3.0,
                    'Department':                 df[dept_col].astype(str)  if dept_col else 'Engineering',
                    'Job_Role':                   df[role_col].astype(str)  if role_col else 'Software Engineer',
                    'Marital_Status':             df[mar_c].astype(str)     if mar_c    else 'Single',
                })
                batch = pd.get_dummies(batch)
                batch = batch.reindex(columns=model_columns, fill_value=0)
                preds       = model.predict(batch)
                predictions = label_encoder.inverse_transform(preds).tolist()
                try:
                    probs_all   = model.predict_proba(batch)
                    confidences = []
                    for pred_lbl, prob_row in zip(predictions, probs_all):
                        raw = float(np.max(prob_row))
                        ll  = pred_lbl.strip().lower()
                        c   = (80+raw*20) if ll=='high' else (55+raw*25) if ll=='average' else (50+raw*30)
                        confidences.append(f"{min(max(c,0),100):.1f}%")
                except:
                    confidences = ["N/A"] * len(predictions)
            except Exception as be:
                print(f"Batch ML error: {be}")
                eng_s  = pd.to_numeric(df[eng_col],  errors='coerce').fillna(50) if eng_col  else pd.Series([50]*len(df))
                miss_s = pd.to_numeric(df[miss_col], errors='coerce').fillna(0)  if miss_col else pd.Series([0]*len(df))
                scores = eng_s - miss_s * 8
                predictions = ['High' if s>65 else 'Low' if s<30 else 'Average' for s in scores]
                confidences = [f"{min(95,max(55,s)):.1f}%" for s in scores]
        else:
            eng_s  = pd.to_numeric(df[eng_col],  errors='coerce').fillna(50) if eng_col  else pd.Series([50]*len(df))
            miss_s = pd.to_numeric(df[miss_col], errors='coerce').fillna(0)  if miss_col else pd.Series([0]*len(df))
            scores = eng_s - miss_s * 8
            predictions = ['High' if s>65 else 'Low' if s<30 else 'Average' for s in scores]
            confidences = [f"{min(95,max(55,s)):.1f}%" for s in scores]

        df = df.reset_index(drop=True)
        for i, (prediction, confidence) in enumerate(zip(predictions, confidences)):
            r      = df.iloc[i]
            name   = str(r[name_col])                    if name_col  else f'Employee {i+1}'
            emp_id = str(r[id_col])                      if id_col    else str(i+1)
            dept   = str(r[dept_col])                    if dept_col  else 'Unknown'
            role   = str(r[role_col])                    if role_col  else 'Employee'
            eng    = float(r[eng_col]) if eng_col else 50.0
            missed = int(r[miss_col])  if miss_col else 0

            if prediction == 'High':      high_c += 1
            elif prediction == 'Average': avg_c  += 1
            else:                         low_c  += 1

            if dept not in dept_stats:
                dept_stats[dept] = {'High':0,'Average':0,'Low':0}
            dept_stats[dept][prediction] = dept_stats[dept].get(prediction, 0) + 1

            results.append({
                'Employee_ID':      emp_id,
                'Employee_Name':    name,
                'Department':       dept,
                'Job_Role':         role,
                'Engagement_Score': round(eng, 1),
                'Prediction':       prediction,
                'Confidence':       confidence,
            })



        return jsonify({
            'total':      len(results),
            'high':       high_c,
            'average':    avg_c,
            'low':        low_c,
            'dept_stats': dept_stats,
            'results':    results[:200],   # first 200 for table display
            'filename':   file.filename,
        })

    except Exception as e:
        import traceback; traceback.print_exc()
        return jsonify({'error': str(e)}), 500


# ─────────────────────────────────────────────
#  EMAIL SCHEDULE SAVE
# ─────────────────────────────────────────────
_email_schedule = {}

@app.route('/api/save_email_schedule', methods=['POST'])
@login_required
def save_email_schedule():
    global _email_schedule
    role = session.get('role', 'employee')
    if role not in ['admin', 'hr_manager']:
        return jsonify({'success': False, 'error': 'Only HR Managers and Admins can save email schedules.'}), 403

    data       = request.json or {}
    frequency  = data.get('frequency', 'weekly')
    recipients = data.get('recipients', '').strip()
    includes   = data.get('includes', [])

    if not recipients:
        return jsonify({'success': False, 'error': 'Please enter at least one recipient email.'}), 400

    # Validate emails
    import re
    emails = [e.strip() for e in recipients.replace(';',',').split(',') if e.strip()]
    invalid = [e for e in emails if not re.match(r'^[\w.+-]+@[\w-]+\.[\w.]+$', e)]
    if invalid:
        return jsonify({'success': False, 'error': f'Invalid email(s): {", ".join(invalid)}'}), 400

    freq_map = {
        'weekly':   'Weekly (Every Monday 9 AM)',
        'biweekly': 'Bi-weekly (Every other Monday)',
        'monthly':  'Monthly (1st of Month, 9 AM)'
    }

    _email_schedule = {
        'frequency':   frequency,
        'freq_label':  freq_map.get(frequency, frequency),
        'recipients':  emails,
        'includes':    includes,
        'saved_by':    session.get('name', 'Unknown'),
        'saved_at':    __import__('datetime').datetime.now().strftime('%d %b %Y, %I:%M %p'),
    }
    # Save to DB
    try:
        db  = get_db()
        cur = db.cursor()
        cur.execute('DELETE FROM email_schedule')
        cur.execute('INSERT INTO email_schedule (frequency,recipients,includes,saved_by) VALUES (%s,%s,%s,%s)',
                    (frequency, ','.join(emails), ','.join(includes), session.get('name','Unknown')))
        db.commit(); db.close()
    except: pass

    include_str = ', '.join(includes) if includes else 'None'
    return jsonify({
        'success':    True,
        'message':    f'Schedule saved! Reports will be sent {freq_map.get(frequency, frequency)} to {len(emails)} recipient(s).',
        'schedule':   _email_schedule,
        'recipients': emails,
        'freq_label': freq_map.get(frequency, frequency),
        'includes':   include_str,
        'saved_at':   _email_schedule['saved_at'],
    })

@app.route('/api/get_email_schedule')
@login_required
def get_email_schedule():
    return jsonify(_email_schedule)


# ─────────────────────────────────────────────
#  ADMIN — PENDING USER MANAGEMENT (DB-backed)
# ─────────────────────────────────────────────
@app.route("/api/admin/pending_users")
@login_required
def pending_users_list():
    if session.get("role") not in ["admin","hr_manager"]:
        return jsonify({"error": "Unauthorized"}), 403
    try:
        db  = get_db()
        cur = db.cursor()
        cur.execute('SELECT email, full_name, status, department, created_at FROM pending_users ORDER BY created_at DESC')
        rows = cur.fetchall()
        db.close()
        return jsonify(rows)
    except Exception as e:
        print(f"[WARN] Database error: {e}")
        return jsonify({"error": "Database unavailable", "data": []}), 200

@app.route("/api/admin/approve_user", methods=["POST"])
@login_required
def approve_user():
    if session.get("role") not in ["admin","hr_manager"]:
        return jsonify({"error": "Unauthorized"}), 403
    email = request.json.get("email","").strip()
    try:
        db  = get_db()
        cur = db.cursor()
        cur.execute('SELECT * FROM pending_users WHERE email=%s', (email,))
        user = cur.fetchone()
        if not user:
            db.close()
            return jsonify({"error":"User not found"}), 404
        base = email.split("@")[0].replace(".","_").replace("-","_")
        username = base; counter = 1
        while True:
            cur.execute('SELECT 1 FROM users WHERE username=%s',(username,))
            if not cur.fetchone(): break
            username = f"{base}_{counter}"; counter += 1
        cur.execute('INSERT INTO users (username,password,role,name,email,department) VALUES (%s,%s,%s,%s,%s,%s)',
                    (username,user['password'],user['role'],user['full_name'],user['email'],user['department']))
        cur.execute('DELETE FROM pending_users WHERE email=%s',(email,))
        db.commit(); db.close()
        return jsonify({"success":True,"message":f"{user['full_name']} approved. Username: {username}"})
    except Exception as e:
        print(f"[WARN] Error approving user: {e}")
        return jsonify({"error": "Database error. Could not approve user."}), 500

@app.route("/api/admin/reject_user", methods=["POST"])
@login_required
def reject_user():
    if session.get("role") not in ["admin","hr_manager"]:
        return jsonify({"error": "Unauthorized"}), 403
    email = request.json.get("email","").strip()
    try:
        db  = get_db()
        cur = db.cursor()
        cur.execute('DELETE FROM pending_users WHERE email=%s',(email,))
        db.commit(); db.close()
        return jsonify({"success":True,"message":"User rejected."})
    except Exception as e:
        print(f"[WARN] Error rejecting user: {e}")
        return jsonify({"error": "Database error. Could not reject user."}), 500

@app.route('/api/session_info')
def session_info():
    if 'user' not in session:
        return jsonify({"logged_in": False})
    return jsonify({
        "logged_in":   True,
        "user":        session.get('user'),
        "name":        session.get('name'),
        "role":        session.get('role'),
        "permissions": ROLE_PERMISSIONS.get(session.get('role','employee'),[])
    })
 
@app.route("/register", methods=["GET", "POST"])
@app.route("/signup", methods=["GET", "POST"])
def register():
    if request.method == "POST":
        # Read form data with whitespace trimming
        full_name        = request.form.get("full_name", "").strip()
        username         = request.form.get("username", "").strip()
        email            = request.form.get("email", "").strip()
        department       = request.form.get("department", "").strip()
        password         = request.form.get("password", "").strip()
        confirm_password = request.form.get("confirm_password", "").strip()

        print(f"[SIGNUP] Received: name={full_name}, email={email}, dept={department}, pwd_len={len(password)}, cpwd_len={len(confirm_password)}")

        # Generate username if not provided
        if not username:
            email_base = email.split("@")[0].strip().lower() if "@" in email else ""
            name_base = "".join(ch.lower() for ch in full_name if ch.isalnum())
            username = email_base or name_base or "user"

            base_username = username
            suffix = 1
            while True:
                db = None
                try:
                    db = get_db()
                    cur = db.cursor()
                    cur.execute('SELECT 1 FROM users WHERE username=%s', (username,))
                    if not cur.fetchone():
                        break
                except Exception as e:
                    print(f"[WARN] Username check error: {e}")
                    break
                finally:
                    if db:
                        db.close()
                username = f"{base_username}{suffix}"
                suffix += 1

        # Basic field validation
        if not full_name or not email or not department:
            print("[ERROR] Missing required fields: name, email, or department")
            return render_template("login.html", reg_error="All fields are required.",
                                   reg_form=request.form, show_signup=True)
        
        # Full name format check
        if not re.fullmatch(r"[A-Za-z]+(?: [A-Za-z]+)*", full_name):
            print(f"[ERROR] Invalid full name format: {full_name}")
            return render_template("login.html", reg_error="Full Name must contain letters only.",
                                   reg_form=request.form, show_signup=True)

        # PASSWORD VALIDATION - Critical checks
        if not password:
            print("[ERROR] Password is empty")
            return render_template("login.html", reg_error="Password is required.",
                                   reg_form=request.form, show_signup=True)
        
        if len(password) < 6:
            print(f"[ERROR] Password too short: {len(password)} characters")
            return render_template("login.html", reg_error="Password must be at least 6 characters.",
                                   reg_form=request.form, show_signup=True)
        
        if not confirm_password:
            print("[ERROR] Confirm password is empty")
            return render_template("login.html", reg_error="Confirm Password is required.",
                                   reg_form=request.form, show_signup=True)
        
        if password != confirm_password:
            print(f"[ERROR] Passwords do not match: {len(password)} vs {len(confirm_password)}")
            return render_template("login.html", reg_error="Passwords do not match.",
                                   reg_form=request.form, show_signup=True)

        print(f"[OK] Password validation passed: {len(password)} chars")

        # Check username uniqueness
        db = None
        try:
            ensure_users_table()
            db = get_db()
            cur = db.cursor()
            cur.execute('SELECT 1 FROM users WHERE username=%s', (username,))
            if cur.fetchone():
                print(f"[ERROR] Username exists: {username}")
                return render_template("login.html", reg_error="Username already exists.",
                                       reg_form=request.form, show_signup=True)
            print(f"[OK] Username available: {username}")
        except Exception as e:
            print(f"[WARN] Could not check username: {e}")
        finally:
            if db:
                db.close()

        # Assign role based on department
        assigned_role = DEPT_ROLE_MAP.get(department, "employee")

        # Insert user into database
        db = None
        db_available = False
        try:
            # Ensure table exists first
            try:
                ensure_users_table()
                db_available = True
            except Exception as tbl_e:
                print(f"[WARN] Table creation failed: {tbl_e}")
                print("[WARN] Database unavailable - using fallback registration")
            
            if db_available:
                db = get_db()
                cur = db.cursor()
                print(f"[INSERT] username={username}, name={full_name}, email={email}, dept={department}, pwd_len={len(password)}")
                cur.execute(
                    'INSERT INTO users (username, password, role, name, email, department) VALUES (%s, %s, %s, %s, %s, %s)',
                    (username, password, assigned_role, full_name, email, department)
                )
                db.commit()
                print(f"[OK] User registered in database: {username}")
            else:
                # Fallback: Add to USERS_DB for immediate login capability
                print(f"[WARN] Registering to in-memory USERS_DB: {username}")
                USERS_DB[username] = {
                    "password": password,
                    "role": assigned_role,
                    "name": full_name,
                    "email": email,
                    "department": department
                }
                print(f"[OK] User registered in memory: {username}")
            
            session["reg_success"] = f"Account created! Welcome {full_name}. Please sign in."
            return redirect(url_for("register"))
        except Exception as e:
            print(f"[ERROR] Registration failed: {type(e).__name__}: {str(e)}")
            import traceback
            traceback.print_exc()
            if db:
                try:
                    db.rollback()
                    print("[OK] Rollback executed")
                except Exception as rb_e:
                    print(f"[ERROR] Rollback failed: {rb_e}")
            return render_template("login.html", reg_error="Registration failed. Please try again.",
                                   reg_form=request.form, show_signup=True)
        finally:
            if db:
                try:
                    db.close()
                except:
                    pass

    reg_success = session.pop("reg_success", None)
    return render_template("login.html", show_signup=False, reg_success=reg_success)


if __name__ == "__main__":
    app.run(debug=True,host="0.0.0.0", port=5000);