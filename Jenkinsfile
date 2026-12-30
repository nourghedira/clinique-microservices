
pipeline {
    agent any

    options {
        timestamps()
        disableConcurrentBuilds()
    }

    environment {
        IMAGE_PREFIX = 'clinique-microservices'
        IMAGE_TAG = "${BUILD_NUMBER}"
        TRIVY_IMAGE = 'aquasec/trivy:0.76.2'
    }

    stages {

        stage('Checkout') {
            steps {
                echo 'Retrieving source code from GitHub...'
                checkout scm
            }
        }

        stage('Build Docker Images') {
            steps {
                echo 'Building the four microservices...'

                sh '''
                    set -eu

                    docker build \
                        -t ${IMAGE_PREFIX}-api-gateway:${IMAGE_TAG} \
                        -t ${IMAGE_PREFIX}-api-gateway:latest \
                        ./api-gateway

                    docker build \
                        -t ${IMAGE_PREFIX}-ms-patients:${IMAGE_TAG} \
                        -t ${IMAGE_PREFIX}-ms-patients:latest \
                        ./ms-patients

                    docker build \
                        -t ${IMAGE_PREFIX}-ms-rendezvous:${IMAGE_TAG} \
                        -t ${IMAGE_PREFIX}-ms-rendezvous:latest \
                        ./ms-rendezvous

                    docker build \
                        -t ${IMAGE_PREFIX}-ms-notifications:${IMAGE_TAG} \
                        -t ${IMAGE_PREFIX}-ms-notifications:latest \
                        ./ms-notifications
                '''
            }
        }

        stage('Trivy Security Scan') {
            steps {
                echo 'Scanning Docker images for critical vulnerabilities...'

                sh '''
                    set -eu

                    for service in \
                        api-gateway \
                        ms-patients \
                        ms-rendezvous \
                        ms-notifications
                    do
                        IMAGE="${IMAGE_PREFIX}-${service}:${IMAGE_TAG}"

                        echo "Scanning ${IMAGE}..."

                        docker run --rm \
                            -v /var/run/docker.sock:/var/run/docker.sock \
                            -v trivy-cache:/root/.cache/ \
                            ${TRIVY_IMAGE} \
                            image \
                            --scanners vuln \
                            --severity CRITICAL \
                            --exit-code 1 \
                            "${IMAGE}"
                    done
                '''
            }
        }
    }

    post {
        success {
            echo 'Docker build and Trivy security scan completed successfully.'
        }

        failure {
            echo 'Pipeline failed. Check the build or security scan logs.'
        }

        always {
            echo 'Pipeline execution finished.'
        }
    }
}
