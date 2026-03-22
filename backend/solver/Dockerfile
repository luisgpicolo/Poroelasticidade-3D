FROM dolfinx/dolfinx:v0.10.0

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# Create results directory
RUN mkdir -p /app/results

ENTRYPOINT ["python", "-m", "solver.run_simulation"]
