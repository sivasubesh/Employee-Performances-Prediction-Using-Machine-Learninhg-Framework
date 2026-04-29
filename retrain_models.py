
import os
import pandas as pd
import numpy as np
import joblib
from datetime import datetime
from typing import Dict, Tuple, Any

from sklearn.ensemble import RandomForestClassifier, GradientBoostingClassifier
from sklearn.preprocessing import LabelEncoder
from sklearn.model_selection import train_test_split
from sklearn.metrics import accuracy_score, precision_score, recall_score, f1_score, confusion_matrix
import warnings

warnings.filterwarnings('ignore')

# ─────────────────────────────────────────────
#  CONFIGURATION
# ─────────────────────────────────────────────
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_PATH = os.path.join(BASE_DIR, 'employee_data_5000.csv')
MODEL_PATH = os.path.join(BASE_DIR, 'employee_model.pkl')
ENCODER_PATH = os.path.join(BASE_DIR, 'label_encoder.pkl')
COLUMNS_PATH = os.path.join(BASE_DIR, 'model_columns.pkl')

# Feature columns for model
FEATURE_COLS = [
    'Age', 'Years_in_Current_Role', 'Training_Periods', 
    'Certifications_Count', 'Monthly_Income', 'Absent_Days', 
    'Missed_Deadlines', 'Engagement_Score', 'Average_Project_Rating'
]

CATEGORICAL_COLS = ['Department', 'Job_Role']
TARGET_COL = 'Performance_Label'


# ─────────────────────────────────────────────
#  DATA LOADING & PREPROCESSING
# ─────────────────────────────────────────────
def load_and_preprocess_data(csv_path: str = DATA_PATH) -> Tuple[pd.DataFrame, Any]:
    """
    Load employee data and preprocess for model training.
    
    Args:
        csv_path: Path to the CSV file
        
    Returns:
        Preprocessed dataframe and label encoder for target variable
    """
    try:
        # Load data
        df = pd.read_csv(csv_path)
        print(f"✅ Loaded {len(df)} records from {csv_path}")
        
        # Handle missing values
        df = df.dropna(subset=[TARGET_COL])
        
        # Create categorical encodings
        for col in CATEGORICAL_COLS:
            if col in df.columns:
                le = LabelEncoder()
                df[col + '_encoded'] = le.fit_transform(df[col].astype(str))
        
        # Encode target variable
        target_encoder = LabelEncoder()
        df['Performance_Label_encoded'] = target_encoder.fit_transform(df[TARGET_COL])
        
        print(f"   Data shape: {df.shape}")
        print(f"   Target classes: {target_encoder.classes_}")
        
        return df, target_encoder
        
    except FileNotFoundError:
        raise FileNotFoundError(f"Data file not found at {csv_path}")
    except Exception as e:
        raise Exception(f"Error loading data: {str(e)}")


def prepare_features(df: pd.DataFrame) -> Tuple[np.ndarray, np.ndarray, list]:
    """
    Prepare feature matrix and target vector.
    
    Args:
        df: Preprocessed dataframe
        
    Returns:
        X (features), y (target), and column names used
    """
    # Build feature set
    feature_set = FEATURE_COLS.copy()
    for col in CATEGORICAL_COLS:
        if col in df.columns:
            feature_set.append(col + '_encoded')
    
    # Filter to available columns
    available_features = [f for f in feature_set if f in df.columns]
    
    X = df[available_features].values
    y = df['Performance_Label_encoded'].values
    
    # Handle NaN values in features
    X = np.nan_to_num(X, nan=0.0, posinf=0.0, neginf=0.0)
    
    print(f"   Features: {len(available_features)} | Samples: {len(X)}")
    
    return X, y, available_features


# ─────────────────────────────────────────────
#  MODEL TRAINING
# ─────────────────────────────────────────────
def train_models(X: np.ndarray, y: np.ndarray, test_size: float = 0.2) -> Dict[str, Any]:
    """
    Train multiple ML models and evaluate them.
    
    Args:
        X: Feature matrix
        y: Target vector
        test_size: Proportion of data to use for testing
        
    Returns:
        Dictionary with model results
    """
    # Split data
    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=test_size, random_state=42, stratify=y
    )
    print(f"   Train: {len(X_train)} | Test: {len(X_test)}")
    
    results = {}
    
    # Model 1: Random Forest
    print("\n   Training Random Forest...")
    rf_model = RandomForestClassifier(
        n_estimators=100, 
        max_depth=15, 
        random_state=42, 
        n_jobs=-1,
        class_weight='balanced'
    )
    rf_model.fit(X_train, y_train)
    rf_pred = rf_model.predict(X_test)
    rf_acc = accuracy_score(y_test, rf_pred)
    results['Random Forest'] = {
        'model': rf_model,
        'accuracy': rf_acc,
        'precision': precision_score(y_test, rf_pred, average='weighted', zero_division=0),
        'recall': recall_score(y_test, rf_pred, average='weighted', zero_division=0),
        'f1': f1_score(y_test, rf_pred, average='weighted', zero_division=0)
    }
    print(f"      Accuracy: {rf_acc:.2%}")
    
    # Model 2: Gradient Boosting
    print("   Training Gradient Boosting...")
    gb_model = GradientBoostingClassifier(
        n_estimators=100, 
        max_depth=7, 
        learning_rate=0.1,
        random_state=42
    )
    gb_model.fit(X_train, y_train)
    gb_pred = gb_model.predict(X_test)
    gb_acc = accuracy_score(y_test, gb_pred)
    results['Gradient Boosting'] = {
        'model': gb_model,
        'accuracy': gb_acc,
        'precision': precision_score(y_test, gb_pred, average='weighted', zero_division=0),
        'recall': recall_score(y_test, gb_pred, average='weighted', zero_division=0),
        'f1': f1_score(y_test, gb_pred, average='weighted', zero_division=0)
    }
    print(f"      Accuracy: {gb_acc:.2%}")
    
    # Ensemble: Average predictions
    print("   Training Ensemble (RF + GB)...")
    ensemble_pred = np.round((rf_pred.astype(float) + gb_pred.astype(float)) / 2)
    ensemble_acc = accuracy_score(y_test, ensemble_pred)
    results['Ensemble'] = {
        'model': {'rf': rf_model, 'gb': gb_model},
        'accuracy': ensemble_acc,
        'type': 'ensemble'
    }
    print(f"      Accuracy: {ensemble_acc:.2%}")
    
    # Select best model
    best_model_name = max(results.keys(), key=lambda k: results[k]['accuracy'])
    best_model_data = results[best_model_name]
    
    print(f"\n    Best Model: {best_model_name} ({best_model_data['accuracy']:.2%})")
    
    return {
        'models': results,
        'best_model_name': best_model_name,
        'best_model': best_model_data['model'],
        'best_accuracy': best_model_data['accuracy'],
        'X_test': X_test,
        'y_test': y_test
    }


# ─────────────────────────────────────────────
#  MODEL PERSISTENCE
# ─────────────────────────────────────────────
def save_models(model_obj: Any, target_encoder: Any, feature_cols: list) -> None:
    """
    Save trained model and encoders to disk.
    
    Args:
        model_obj: Trained model object
        target_encoder: LabelEncoder for target variable
        feature_cols: List of feature column names
    """
    try:
        joblib.dump(model_obj, MODEL_PATH)
        joblib.dump(target_encoder, ENCODER_PATH)
        joblib.dump(feature_cols, COLUMNS_PATH)
        print(f"✅ Models saved to {BASE_DIR}/")
    except Exception as e:
        print(f"⚠️  Error saving models: {e}")


def load_models():
    """Load pre-trained models and encoders."""
    try:
        model = joblib.load(MODEL_PATH)
        encoder = joblib.load(ENCODER_PATH)
        columns = joblib.load(COLUMNS_PATH)
        return model, encoder, columns
    except FileNotFoundError:
        print("⚠️  No pre-trained models found. Run retrain_all() first.")
        return None, None, None


# ─────────────────────────────────────────────
#  MAIN RETRAINING PIPELINE
# ─────────────────────────────────────────────
def retrain_all() -> Dict[str, Any]:
    """
    Execute complete model retraining pipeline.
    
    Returns:
        Dictionary with training results and metrics
    """
    print("\n" + "="*60)
    print("🔄 STARTING MODEL RETRAIN PIPELINE")
    print("="*60)
    
    start_time = datetime.now()
    
    try:
        # Step 1: Load and preprocess data
        print("\n[1/4] Loading and preprocessing data...")
        df, target_encoder = load_and_preprocess_data()
        
        # Step 2: Prepare features
        print("\n[2/4] Preparing features...")
        X, y, feature_cols = prepare_features(df)
        
        # Step 3: Train models
        print("\n[3/4] Training models...")
        training_results = train_models(X, y)
        
        # Step 4: Save models
        print("\n[4/4] Saving models...")
        save_models(training_results['best_model'], target_encoder, feature_cols)
        
        # Calculate elapsed time
        elapsed = (datetime.now() - start_time).total_seconds()
        
        # Prepare response
        result = {
            'status': 'success',
            'timestamp': datetime.now().isoformat(),
            'elapsed_seconds': round(elapsed, 2),
            'records_used': len(df),
            'test_size': len(training_results['X_test']),
            'best_model': training_results['best_model_name'],
            'accuracy': round(training_results['best_accuracy'] * 100, 2),
            'all_models': {
                name: {
                    'accuracy': round(data['accuracy'] * 100, 2),
                    'precision': round(data.get('precision', 0) * 100, 2),
                    'recall': round(data.get('recall', 0) * 100, 2),
                    'f1': round(data.get('f1', 0) * 100, 2)
                }
                for name, data in training_results['models'].items()
            }
        }
        
        print("\n" + "="*60)
        print("✅ RETRAIN COMPLETED SUCCESSFULLY")
        print("="*60)
        print(f"   Best Model: {result['best_model']}")
        print(f"   Accuracy: {result['accuracy']}%")
        print(f"   Time: {result['elapsed_seconds']}s")
        print("="*60 + "\n")
        
        return result
        
    except Exception as e:
        error_msg = f"Error during retraining: {str(e)}"
        print(f"\n {error_msg}")
        return {
            'status': 'error',
            'error': error_msg,
            'timestamp': datetime.now().isoformat()
        }


# ─────────────────────────────────────────────
#  CLI INTERFACE
# ─────────────────────────────────────────────
if __name__ == "__main__":
    import sys
    
    if len(sys.argv) > 1 and sys.argv[1] == 'retrain':
        result = retrain_all()
    else:
        print("Usage: python retrain_models.py retrain")
        print("\nOr import in your Flask app:")
        print("  from retrain_models import retrain_all, load_models")
