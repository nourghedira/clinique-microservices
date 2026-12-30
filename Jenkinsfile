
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

        AWS_ACCOUNT_ID = '058984880999'
        AWS_REGION = 'us-east-1'
        AWS_CLI_IMAGE = 'amazon/aws-cli:latest'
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

        stage('Verify AWS Identity') {
            steps {
                echo 'Verifying AWS Academy credentials...'

                withCredentials([
                    string(
                        credentialsId: 'aws-access-key-id',
                        variable: 'AWS_ACCESS_KEY_ID'
                    ),
                    string(
                        credentialsId: 'aws-secret-access-key',
                        variable: 'AWS_SECRET_ACCESS_KEY'
                    ),
                    string(
                        credentialsId: 'aws-session-token',
                        variable: 'AWS_SESSION_TOKEN'
                    )
                ]) {
                    sh '''
                        set +x
                        set -eu

                        docker run --rm \
                            -e AWS_ACCESS_KEY_ID \
                            -e AWS_SECRET_ACCESS_KEY \
                            -e AWS_SESSION_TOKEN \
                            -e AWS_DEFAULT_REGION=${AWS_REGION} \
                            ${AWS_CLI_IMAGE} \
                            sts get-caller-identity
                    '''
                }
            }
        }

        stage('Push Docker Images to Amazon ECR') {
            steps {
                echo 'Authenticating and pushing Docker images to Amazon ECR...'

                withCredentials([
                    string(
                        credentialsId: 'aws-access-key-id',
                        variable: 'AWS_ACCESS_KEY_ID'
                    ),
                    string(
                        credentialsId: 'aws-secret-access-key',
                        variable: 'AWS_SECRET_ACCESS_KEY'
                    ),
                    string(
                        credentialsId: 'aws-session-token',
                        variable: 'AWS_SESSION_TOKEN'
                    )
                ]) {
                    sh '''
                        set +x
                        set -eu

                        ECR_REGISTRY="${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com"

                        DOCKER_CONFIG="$(mktemp -d)"
                        export DOCKER_CONFIG

                        cleanup() {
                            docker logout "${ECR_REGISTRY}" >/dev/null 2>&1 || true
                            rm -rf "${DOCKER_CONFIG}"
                        }

                        trap cleanup EXIT

                        echo "Authenticating with Amazon ECR..."

                        docker run --rm \
                            -e AWS_ACCESS_KEY_ID \
                            -e AWS_SECRET_ACCESS_KEY \
                            -e AWS_SESSION_TOKEN \
                            -e AWS_DEFAULT_REGION=${AWS_REGION} \
                            ${AWS_CLI_IMAGE} \
                            ecr get-login-password \
                            --region ${AWS_REGION} \
                        | docker login \
                            --username AWS \
                            --password-stdin \
                            "${ECR_REGISTRY}"

                        for service in \
                            api-gateway \
                            ms-patients \
                            ms-rendezvous \
                            ms-notifications
                        do
                            LOCAL_IMAGE="${IMAGE_PREFIX}-${service}"
                            ECR_IMAGE="${ECR_REGISTRY}/${LOCAL_IMAGE}"

                            echo "Preparing ${LOCAL_IMAGE}..."

                            docker tag \
                                "${LOCAL_IMAGE}:${IMAGE_TAG}" \
                                "${ECR_IMAGE}:${IMAGE_TAG}"

                            docker tag \
                                "${LOCAL_IMAGE}:latest" \
                                "${ECR_IMAGE}:latest"

                            echo "Pushing ${ECR_IMAGE}:${IMAGE_TAG}..."
                            docker push "${ECR_IMAGE}:${IMAGE_TAG}"

                            echo "Pushing ${ECR_IMAGE}:latest..."
                            docker push "${ECR_IMAGE}:latest"
                        done

                        echo 'All four microservices have been pushed to Amazon ECR.'
                    '''
                }
            }
        }
    }

    post {
        success {
            echo 'Docker build, Trivy security scan and Amazon ECR push completed successfully.'
        }

        failure {
            echo 'Pipeline failed. Check the build, security scan or AWS logs.'
        }

        always {
            echo 'Pipeline execution finished.'
        }
    }
}
